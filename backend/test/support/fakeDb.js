// A small in-memory stand-in for MongoDB used by tests and local verification
// harnesses. It patches the static query methods of the REAL Mongoose models
// (so real schemas, validation, defaults and `toObject()` still apply) and
// supports the subset of query features this project's controllers use:
// find / findOne / findById / exists / countDocuments / create, with
// $or, $ne, $in, regex and equality filters, populate, sort, skip, limit,
// select and lean. No MongoDB or network is needed.
import mongoose from "mongoose";

const sameId = (a, b) => String(a) === String(b);

function fieldOf(doc, path) {
  const v = doc[path];
  if (v !== undefined || !doc.toObject) return v;
  // dotted paths ("image.public_id") are resolved on the plain object
  const walk = (value, keys) => {
    if (value == null || !keys.length) return value;
    if (Array.isArray(value)) return value.flatMap((item) => walk(item, keys));
    return walk(value[keys[0]], keys.slice(1));
  };
  return walk(doc.toObject(), path.split("."));
}

function test(value, cond) {
  if (cond instanceof RegExp) {
    return Array.isArray(value) ? value.some((v) => cond.test(String(v))) : cond.test(String(value ?? ""));
  }
  if (cond && typeof cond === "object" && !(cond instanceof mongoose.Types.ObjectId) && !Array.isArray(cond)) {
    if ("$ne" in cond && (Array.isArray(value) ? value.some((v) => sameId(v, cond.$ne)) : sameId(value, cond.$ne))) return false;
    if ("$in" in cond) {
      const list = cond.$in.map(String);
      if (!(Array.isArray(value) ? value.some((v) => list.includes(String(v))) : list.includes(String(value)))) return false;
    }
    if ("$regex" in cond && !new RegExp(cond.$regex, cond.$options).test(String(value ?? ""))) return false;
    return true;
  }
  if (Array.isArray(value)) return value.some((v) => sameId(v, cond));
  return sameId(value, cond);
}

function matches(doc, filter = {}) {
  for (const [k, cond] of Object.entries(filter)) {
    if (k === "$or") {
      if (!cond.some((f) => matches(doc, f))) return false;
    } else if (k === "$and") {
      if (!cond.every((f) => matches(doc, f))) return false;
    } else if (!test(fieldOf(doc, k), cond)) return false;
  }
  return true;
}

class Query {
  constructor(run) {
    this.run = run;
    this.opts = { sort: null, skip: 0, limit: null, lean: false, populate: [] };
  }
  select() { return this; }
  lean() { this.opts.lean = true; return this; }
  populate(spec) { this.opts.populate.push(spec); return this; }
  sort(s) { this.opts.sort = s; return this; }
  skip(n) { this.opts.skip = n; return this; }
  limit(n) { this.opts.limit = n; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.run(this.opts)).then(res, rej); }
  catch(rej) { return this.then(undefined, rej); }
}

export function installFakeDb({ models }) {
  const stores = new Map(); // Model -> array of docs
  const byName = {};
  for (const M of models) {
    stores.set(M, []);
    byName[M.modelName] = M;
  }

  const finish = (Model, docs, opts) => {
    let out = [...docs];
    if (opts.sort) {
      const keys = Object.entries(opts.sort);
      out.sort((a, b) => {
        for (const [field, dir] of keys) {
          const av = fieldOf(a, field), bv = fieldOf(b, field);
          // booleans / dates / numbers / strings all order sensibly via > <
          const cmp = av > bv ? 1 : av < bv ? -1 : 0;
          if (cmp !== 0) return dir === -1 || dir === "desc" ? -cmp : cmp;
        }
        return 0;
      });
    }
    if (opts.skip) out = out.slice(opts.skip);
    if (opts.limit != null) out = out.slice(0, opts.limit);
    // populate: replace a ref field by the referenced document
    const populated = out.map((doc) => {
      let view = doc;
      for (const spec of opts.populate) {
        const path = typeof spec === "string" ? spec : spec.path;
        const schemaPath = Model.schema.path(path);
        const ref = schemaPath?.options?.ref ?? schemaPath?.caster?.options?.ref ?? schemaPath?.embeddedSchemaType?.options?.ref ?? schemaPath?.getEmbeddedSchemaType?.()?.options?.ref;
        const RefModel = byName[ref];
        if (!RefModel) continue;
        const raw = fieldOf(doc, path);
        const lookup = (id) => {
          const t = stores.get(RefModel).find((d) => sameId(d._id, id)) ?? null;
          return t && spec.match && !matches(t, spec.match) ? null : t; // populate({ match })
        };
        // array refs populate to an array of the documents that still exist
        const target = Array.isArray(raw) ? raw.map(lookup).filter(Boolean) : lookup(raw);
        // A Proxy (not Object.create) so Mongoose getters for every other
        // path still run against the real document.
        const base = view;
        view = new Proxy(base, {
          get: (t, prop) => (prop === path ? target : Reflect.get(t, prop, t)),
        });
      }
      return view;
    });
    if (opts.lean) {
      return populated.map((d) => {
        const plain = d.toObject ? d.toObject() : { ...d };
        for (const spec of opts.populate) {
          const path = typeof spec === "string" ? spec : spec.path;
          if (Array.isArray(d[path])) plain[path] = d[path].map((x) => (x.toObject ? x.toObject() : x));
          else if (d[path] && d[path].toObject) plain[path] = d[path].toObject();
        }
        return plain;
      });
    }
    return populated;
  };

  for (const Model of models) {
    const store = stores.get(Model);
    const wire = (doc) => {
      doc.save = async function save() {
        await this.validate();
        if (!store.includes(this)) store.push(this);
        this.updatedAt = new Date();
        return this;
      };
      doc.deleteOne = async function deleteOne() {
        const i = store.indexOf(this);
        if (i >= 0) store.splice(i, 1);
      };
      return doc;
    };
    Model.__wire = wire;
    Model.find = (filter) => new Query((o) => finish(Model, store.filter((d) => matches(d, filter)), o));
    Model.findOne = (filter) => new Query((o) => finish(Model, store.filter((d) => matches(d, filter)), { ...o, limit: 1 })[0] ?? null);
    Model.findById = (id) => new Query((o) => finish(Model, store.filter((d) => sameId(d._id, id)), o)[0] ?? null);
    Model.exists = async (filter) => (store.find((d) => matches(d, filter)) ? { _id: 1 } : null);
    Model.countDocuments = async (filter) => store.filter((d) => matches(d, filter)).length;
    Model.create = async (data) => {
      const doc = wire(new Model(data));
      doc.createdAt = new Date();
      await doc.save();
      return doc;
    };
    Model.findByIdAndDelete = async (id) => {
      const d = store.find((x) => sameId(x._id, id));
      if (d) store.splice(store.indexOf(d), 1);
      return d ?? null;
    };
  }
  return {
    all: (Model) => stores.get(Model),
    add: (Model, data) => {
      const doc = Model.__wire(new Model(data));
      doc.createdAt = new Date();
      stores.get(Model).push(doc);
      return doc;
    },
  };
}
