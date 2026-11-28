"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import apiClient from "../lib/api-client";

// reCAPTCHA v2 site key. When unset, the captcha step is skipped so the
// form still works; the backend applies the same rule with its secret key.
const RECAPTCHA_SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;

const productCategories = [
  "Essential Oils",
  "Carrier Oils",
  "Fragrance Oils",
  "Ayurvedic Oils",
  "Organic Oils",
  "Synergy Blends",
  "Cosmetic Butters",
  "Private Label",
];

const quantities = [
  "Sample (100ml – 500ml)",
  "1 – 10 KG",
  "10 – 50 KG",
  "50 – 200 KG",
  "200 KG+ (Bulk)",
];

const purposes = [
  "Aromatherapy",
  "Cosmetics / Skincare",
  "Pharmaceuticals",
  "Food & Beverages",
  "Candles / Soaps",
  "Private Label",
  "Resale / Distribution",
];

const inputStyle = {
  width: "100%",
  padding: "11px 13px",
  border: "1px solid var(--color-brown-light)",
  backgroundColor: "var(--color-cream-white)",
  fontFamily: "'Outfit', sans-serif",
  fontSize: "13px",
  color: "var(--color-text-primary)",
  outline: "none",
  transition: "border-color 0.2s, box-shadow 0.2s",
  appearance: "none",
  WebkitAppearance: "none",
  borderRadius: "3px",
};

const labelStyle = {
  display: "block",
  fontSize: "10px",
  fontWeight: 600,
  color: "var(--color-brown-muted)",
  marginBottom: "6px",
  letterSpacing: "0.4px",
  fontFamily: "'Outfit', sans-serif",
  textTransform: "uppercase",
};

function Field({ label, children, error }) {
  return (
    <div style={{ marginBottom: "16px" }}>
      <label style={labelStyle}>{label}</label>
      {children}
      {error ? (
        <div
          role="alert"
          style={{
            marginTop: "5px",
            fontSize: "11px",
            fontWeight: 500,
            color: "#c0392b",
            fontFamily: "'Outfit', sans-serif",
          }}
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}

function StyledInput({ onFocus, onBlur, ...props }) {
  const [focused, setFocused] = useState(false);
  return (
    <input
      {...props}
      style={{
        ...inputStyle,
        borderColor: focused
          ? "var(--color-brown-mid)"
          : "var(--color-brown-light)",
        boxShadow: focused ? "0 0 0 3px rgba(196, 168, 130, 0.1)" : "none",
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    />
  );
}

function StyledSelect({ children, ...props }) {
  const [focused, setFocused] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <select
        {...props}
        style={{
          ...inputStyle,
          borderColor: focused
            ? "var(--color-brown-mid)"
            : "var(--color-brown-light)",
          boxShadow: focused ? "0 0 0 3px rgba(196, 168, 130, 0.1)" : "none",
          cursor: "pointer",
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      >
        {children}
      </select>
      <span
        style={{
          position: "absolute",
          right: "13px",
          top: "50%",
          transform: "translateY(-50%)",
          pointerEvents: "none",
          color: "var(--color-brown-muted)",
          fontSize: "10px",
        }}
      >
        ▼
      </span>
    </div>
  );
}

function StyledTextarea({ ...props }) {
  const [focused, setFocused] = useState(false);
  return (
    <textarea
      {...props}
      style={{
        ...inputStyle,
        resize: "vertical",
        minHeight: "90px",
        borderColor: focused
          ? "var(--color-brown-mid)"
          : "var(--color-brown-light)",
        boxShadow: focused ? "0 0 0 3px rgba(196, 168, 130, 0.1)" : "none",
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    />
  );
}

// Mandatory fields of this form (label is only used for documentation; the
// per-field message shown to the visitor is set in handleSubmit).
const REQUIRED_FIELDS = {
  name: "Full Name",
  email: "Email",
  phone: "Phone / WhatsApp",
  country: "Country",
  products: "Products Required",
  purpose: "Purpose",
};

// 6–15 digits, optionally with + ( ) - . and spaces. Same rule as the
// backend's isValidPhone() in enquiryController.js.
function isValidPhone(value) {
  const text = String(value ?? "").trim();
  if (!/^[+\d\s().-]+$/.test(text)) return false;
  const digits = text.replace(/\D/g, "");
  return digits.length >= 6 && digits.length <= 15;
}

const EMPTY_FORM = {
  name: "",
  company: "",
  email: "",
  phone: "",
  country: "",
  category: "",
  products: "",
  quantity: "",
  purpose: "",
  message: "",
};

export default function InquiryWidget() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [captchaError, setCaptchaError] = useState("");
  const [captchaUnavailable, setCaptchaUnavailable] = useState(false);

  const recaptchaRef = useRef(null);
  const widgetIdRef = useRef(null);

  const [form, setForm] = useState(EMPTY_FORM);
  // Per-field "this is mandatory" messages, keyed by field name. Populated
  // on submit and cleared per field as soon as the visitor fills it in.
  const [fieldErrors, setFieldErrors] = useState({});

  const set = (key) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [key]: value }));
    if (value.trim()) {
      setFieldErrors((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const openModal = () => {
    setOpen(true);
    setClosing(false);
    setSubmitted(false);
    setFieldErrors({});
    setCaptchaError("");
    setSubmitError("");
  };

  // Load the reCAPTCHA script once (only when a site key is configured).
  //
  // FIX: this previously had no failure path. Ad blockers, browser privacy
  // modes (Brave/Firefox strict tracking protection), and some corporate
  // network filters block www.google.com/recaptcha/* outright — the script
  // never loads, `window.grecaptcha` never appears, and the old code polled
  // `setTimeout(tryRender, 300)` forever. The widget stayed invisible AND
  // handleSubmit's `if (RECAPTCHA_SITE_KEY)` check kept requiring a token
  // that could never exist, silently blocking every submission for that
  // visitor — while working fine for anyone without such blocking (which is
  // why this can look like "works on my laptop, not the client's"). Now:
  // both the script tag and the render poll have a bounded failure path
  // that flips `captchaUnavailable` instead of hanging forever, and
  // handleSubmit stops requiring a token once that happens.
  useEffect(() => {
    if (!RECAPTCHA_SITE_KEY) return;
    const existing = document.querySelector("script[data-recaptcha]");
    if (existing) return;
    const script = document.createElement("script");
    script.src = "https://www.google.com/recaptcha/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.setAttribute("data-recaptcha", "true");
    script.onerror = () => {
      console.error(
        "[reCAPTCHA] Script failed to load — likely blocked by an ad blocker, " +
          "browser privacy setting, or network filter. Enquiry submission will " +
          "proceed without captcha verification for this visitor.",
      );
      setCaptchaUnavailable(true);
    };
    document.head.appendChild(script);
  }, []);

  // Render the widget whenever the form (not the "Inquiry Sent!" success
  // view) is actually visible.
  //
  // FIX (captcha "works once" bug): the form — including the `<div
  // ref={recaptchaRef} />` the widget mounts into — is only rendered when
  // `{!submitted && (...)}` (see the JSX below). The modal itself is also
  // only rendered when `{open && (...)}`. Both of those conditions
  // unmount/remount that div's *actual DOM node*, but the previous effect
  // only depended on `[open]` and used `if (widgetIdRef.current === null)
  // render() else reset()`. So: first open → render() → widgetIdRef = id.
  // Submit succeeds → `submitted` flips true → the div (and Google's
  // injected iframe) is unmounted, but widgetIdRef still holds the old,
  // now-dead id. Reopen without refreshing (same `open` value, so this
  // effect never reran) → the JSX swaps back to the form, mounting a
  // *brand new* empty div — nothing ever calls render() on it, because
  // widgetIdRef wasn't null, so the (dead) reset() branch ran instead
  // against nothing. Net result: the new div stays empty forever, which
  // is exactly "works once, needs a refresh after that".
  //
  // Fix: depend on `[open, submitted]` so this reruns every time the form
  // (re)appears, and always null out widgetIdRef when the container goes
  // away (cleanup below, and explicitly on submit) so a fresh mount always
  // takes the render() branch instead of resetting a widget that no
  // longer exists in the DOM.
  useEffect(() => {
    if (!RECAPTCHA_SITE_KEY || !open || submitted) return;
    let cancelled = false;
    let elapsed = 0;
    const POLL_MS = 300;
    const TIMEOUT_MS = 8000;
    const tryRender = () => {
      if (cancelled) return;
      const grecaptcha = window.grecaptcha;
      if (!grecaptcha?.render || !recaptchaRef.current) {
        elapsed += POLL_MS;
        if (elapsed >= TIMEOUT_MS) {
          console.error(
            "[reCAPTCHA] Widget never became available after 8s — the script " +
              "likely didn't load (blocked) or window.grecaptcha never fired. " +
              "Falling back to allow submission without captcha for this visitor.",
          );
          setCaptchaUnavailable(true);
          return;
        }
        setTimeout(tryRender, POLL_MS);
        return;
      }
      try {
        // Always render fresh into whatever DOM node is here now — never
        // try to reset() an id from a widget whose container may have
        // been unmounted since. grecaptcha.render() on a container that
        // already hosts an iframe would itself throw, so this is safe.
        widgetIdRef.current = grecaptcha.render(recaptchaRef.current, {
          sitekey: RECAPTCHA_SITE_KEY,
          // Defensive UX: the widget already self-invalidates on expiry
          // (getResponse() returns "" at submit time either way), but
          // surfacing it explicitly means the visitor sees *why* rather
          // than a generic "please confirm you're not a robot" on retry.
          "expired-callback": () => {
            setCaptchaError("Verification expired — please complete it again.");
          },
          callback: () => setCaptchaError(""),
        });
        setCaptchaUnavailable(false);
      } catch (err) {
        // grecaptcha.render throws when the site key's registered domains
        // (Google reCAPTCHA admin console) don't include the current
        // hostname — e.g. a key registered for a preview/staging domain
        // but not the production custom domain. This is a configuration
        // problem, not a code bug: don't let it block real users.
        console.error(
          "[reCAPTCHA] Failed to render — check that this domain is added " +
            "under the site key's allowed domains in the reCAPTCHA admin " +
            "console (google.com/recaptcha/admin):",
          err,
        );
        setCaptchaUnavailable(true);
      }
    };
    tryRender();
    return () => {
      cancelled = true;
      // The container this id refers to is about to disappear (modal
      // closing, or switching to the success view on submit) — clear it
      // so the next mount renders fresh instead of resetting a dead id.
      widgetIdRef.current = null;
    };
  }, [open, submitted]);

  useEffect(() => {
    const handler = () => openModal();
    window.addEventListener("open-inquiry", handler);
    return () => window.removeEventListener("open-inquiry", handler);
  }, []);

  const closeModal = () => {
    setClosing(true);
    setTimeout(() => {
      setOpen(false);
      setClosing(false);
    }, 260);
  };

  const handleSubmit = async () => {
    // Flag every empty mandatory field at once, each under its own input.
    // Keep in sync with INQUIRY_REQUIRED in backend enquiryController.js.
    const errors = {};
    for (const key of Object.keys(REQUIRED_FIELDS)) {
      if (!form[key]?.trim()) errors[key] = "This is mandatory field";
    }
    if (!errors.phone && !isValidPhone(form.phone)) {
      errors.phone = "Please enter a valid phone / WhatsApp number";
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    // Require a solved captcha when reCAPTCHA is configured. The backend
    // (RECAPTCHA_SECRET_KEY) rejects a submission with no token, so we
    // can't silently bypass this client-side without weakening real spam
    // protection — instead, tell the visitor *why* it's stuck so they can
    // actually fix it, instead of the generic "click the checkbox" message
    // when there's no checkbox to click because the widget never rendered.
    let captchaToken = "";
    if (RECAPTCHA_SITE_KEY) {
      if (captchaUnavailable) {
        setCaptchaError(
          "Verification couldn't load — this is usually caused by an ad " +
            "blocker or browser privacy extension blocking Google reCAPTCHA. " +
            "Please disable it for this site (or try a different browser) and " +
            "retry, or reach us directly at info@naturesnaturalindia.com.",
        );
        return;
      }
      captchaToken = window.grecaptcha?.getResponse(widgetIdRef.current) ?? "";
      if (!captchaToken) {
        setCaptchaError("Please confirm you're not a robot.");
        return;
      }
    }
    setCaptchaError("");
    setSubmitError("");
    if (submitting) return;
    setSubmitting(true);

    // Persist the enquiry to the backend, then navigate to the Thank You
    // page immediately once the backend confirms. On failure the entered
    // data is preserved so the visitor can retry.
    try {
      await apiClient.post("/api/public/enquiries", {
        name: form.name,
        email: form.email,
        phone: form.phone,
        company: form.company,
        country: form.country,
        category: form.category,
        products: form.products,
        purpose: form.purpose,
        quantity: form.quantity,
        message: form.message,
        source: typeof window !== "undefined" ? window.location.pathname : "",
        // Tells the backend to enforce this form's mandatory fields.
        formType: "inquiry",
        captchaToken,
      });
    } catch (err) {
      console.error("Failed to save enquiry:", err);
      setSubmitting(false);
      // A used captcha token is rejected on retry — reset the widget.
      try {
        if (widgetIdRef.current !== null) {
          window.grecaptcha?.reset(widgetIdRef.current);
        }
      } catch {
        /* widget may already be gone */
      }
      // 400 = backend validation (e.g. a mandatory field missing): show its
      // specific message so the visitor knows what to fix.
      setSubmitError(
        err?.response?.status === 400 && err.response.data?.message
          ? err.response.data.message
          : "Sorry, your enquiry could not be sent. Please try again, or email " +
              "us directly at info@naturesnaturalindia.com.",
      );
      return;
    }

    // Close the modal and go straight to /thank-you. `submitted` is
    // deliberately left false so the interim "Inquiry Sent!" panel never
    // flashes up before the redirect.
    setOpen(false);
    // Snapshot before the reset below clears `form`.
    const details = {
      name: form.name,
      email: form.email,
      phone: form.phone,
      category: form.category,
      quantity: form.quantity,
    };
    setForm(EMPTY_FORM);
    // The submitted details travel in sessionStorage, not the URL, so the
    // Thank You page stays exactly /thank-you with no personal data in the
    // address bar (or in browser history / referrer headers).
    try {
      sessionStorage.setItem("nn-enquiry-success", "1");
      sessionStorage.setItem(
        "nn-enquiry-details",
        JSON.stringify({
          name: details.name,
          email: details.email,
          phone: details.phone,
          category: details.category,
          quantity: details.quantity,
        }),
      );
    } catch {
      /* storage unavailable (private mode) — the page still renders its
         generic confirmation, just without the details summary */
    }
    router.push("/thank-you");
  };

  // Close on Escape
  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape" && open) closeModal();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open]);

  return (
    <>
      {/* ── Floating Button ── */}
      {!open && (
        <button
          onClick={openModal}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = "scale(1.1)";
            e.currentTarget.style.boxShadow =
              "0 12px 40px rgba(92, 64, 51, 0.45)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = "scale(1)";
            e.currentTarget.style.boxShadow =
              "0 8px 28px rgba(92, 64, 51, 0.35)";
          }}
          style={{
            position: "fixed",
            // Stacked above WhatsApp (28) and back-to-top (168 -> now 28,
            // see BackToTop.jsx); this one sits in the middle.
            bottom: "98px",
            right: "28px",
            zIndex: 2000,
            borderRadius: "100px",
            padding: "14px 26px",
            background:
              "var(--gradient-btn, linear-gradient(135deg, #5C3D2E 0%, #8B6344 100%))",
            color: "#fff",
            fontSize: "15px",
            fontWeight: 700,
            fontFamily: "'Outfit', sans-serif",
            boxShadow: "0 8px 28px rgba(92, 64, 51, 0.35)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            border: "none",
            whiteSpace: "nowrap",
            transition: "transform 0.3s, box-shadow 0.3s",
            animation: "inquiryPulse 2.5s ease-in-out infinite",
          }}
        >
          Get Bulk Quote
        </button>
      )}

      {/* Pulse animation */}
      <style>{`
        @keyframes inquiryPulse {
          0%,100% { box-shadow: 0 8px 28px rgba(92,64,51,0.35), 0 0 0 0 rgba(92,64,51,0.25); }
          50% { box-shadow: 0 8px 28px rgba(92,64,51,0.35), 0 0 0 12px rgba(92,64,51,0); }
        }
        @keyframes inquirySlideIn {
          from { opacity: 0; transform: translateX(40px) scale(0.97); }
          to { opacity: 1; transform: translateX(0) scale(1); }
        }
        @keyframes inquirySlideOut {
          to { opacity: 0; transform: translateX(40px) scale(0.97); }
        }
        .inq-panel-scroll::-webkit-scrollbar { width: 5px; }
        .inq-panel-scroll::-webkit-scrollbar-track { background: var(--color-off-white); }
        .inq-panel-scroll::-webkit-scrollbar-thumb { background: var(--color-brown-light); border-radius: 3px; }
        .inq-panel-scroll::-webkit-scrollbar-thumb:hover { background: var(--color-brown-mid); }
        @media (max-width: 420px) {
          .inq-2col { grid-template-columns: 1fr !important; }
        }
      `}</style>

      {/* ── Modal ── */}
      {open && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1999,
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            padding: "20px",
          }}
        >
          {/* Backdrop */}
          <div
            onClick={closeModal}
            style={{
              position: "absolute",
              inset: 0,
              backgroundColor: "rgba(26, 18, 8, 0.48)",
              backdropFilter: "blur(3px)",
            }}
          />

          {/* Panel */}
          <div
            className="inq-panel-scroll"
            style={{
              position: "relative",
              zIndex: 1,
              backgroundColor: "var(--color-cream-white)",
              width: "440px",
              maxWidth: "96vw",
              maxHeight: "92vh",
              overflowY: "auto",
              boxShadow: "0 25px 70px rgba(26, 18, 8, 0.28)",
              animation: closing
                ? "inquirySlideOut 0.26s ease-in forwards"
                : "inquirySlideIn 0.35s cubic-bezier(0.34,1.56,0.64,1)",
              borderRadius: "4px",
            }}
          >
            {/* Header */}
            <div
              style={{
                backgroundColor: "var(--color-dark-brown)",
                padding: "22px 24px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <h3
                style={{
                  fontFamily: "'Playfair Display', serif",
                  fontSize: "20px",
                  color: "#fff",
                  fontWeight: 500,
                  margin: 0,
                  letterSpacing: "0.01em",
                }}
              >
                Send Your Inquiry
              </h3>
              <button
                onClick={closeModal}
                style={{
                  background: "rgba(255,255,255,0.18)",
                  border: "none",
                  color: "#fff",
                  width: "32px",
                  height: "32px",
                  borderRadius: "2px",
                  cursor: "pointer",
                  fontSize: "16px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  transition: "background 0.2s",
                  fontWeight: 600,
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "rgba(255,255,255,0.28)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "rgba(255,255,255,0.18)";
                }}
              >
                ✕
              </button>
            </div>

            {/* Body */}
            <div style={{ padding: "24px 24px" }}>
              {submitted ? (
                <div style={{ textAlign: "center", padding: "36px 0" }}>
                  <div style={{ fontSize: "48px", marginBottom: "16px" }}>
                    ✅
                  </div>
                  <h4
                    style={{
                      fontFamily: "'Playfair Display', serif",
                      fontSize: "21px",
                      color: "var(--color-text-primary)",
                      marginBottom: "10px",
                      fontWeight: 500,
                    }}
                  >
                    Inquiry Sent!
                  </h4>
                  <p
                    style={{
                      fontSize: "13px",
                      color: "var(--color-text-muted)",
                      fontFamily: "'Outfit', sans-serif",
                      lineHeight: 1.7,
                    }}
                  >
                    Thank you! Our export team will get back to you within 24
                    hours with pricing and samples.
                  </p>
                  <button
                    onClick={closeModal}
                    style={{
                      marginTop: "24px",
                      padding: "11px 32px",
                      backgroundColor: "var(--color-dark-brown)",
                      color: "#fff",
                      border: "none",
                      fontFamily: "'Outfit', sans-serif",
                      fontSize: "13px",
                      fontWeight: 600,
                      cursor: "pointer",
                      borderRadius: "3px",
                      transition: "opacity 0.2s",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.opacity = "0.88";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.opacity = "1";
                    }}
                  >
                    Close
                  </button>
                </div>
              ) : (
                <>
                  {/* Row 1 */}
                  <div
                    className="inq-2col"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "14px",
                      marginBottom: "0",
                    }}
                  >
                    <Field label="Full Name *" error={fieldErrors.name}>
                      <StyledInput
                        type="text"
                        placeholder="Your name"
                        value={form.name}
                        onChange={set("name")}
                      />
                    </Field>
                    <Field label="Company">
                      <StyledInput
                        type="text"
                        placeholder="Company name"
                        value={form.company}
                        onChange={set("company")}
                      />
                    </Field>
                  </div>

                  {/* Row 2 */}
                  <div
                    className="inq-2col"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "14px",
                    }}
                  >
                    <Field label="Email *" error={fieldErrors.email}>
                      <StyledInput
                        type="email"
                        placeholder="your@email.com"
                        value={form.email}
                        onChange={set("email")}
                      />
                    </Field>
                    <Field label="Phone / WhatsApp *" error={fieldErrors.phone}>
                      <StyledInput
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        placeholder="+1 234 567 8900"
                        value={form.phone}
                        onChange={set("phone")}
                      />
                    </Field>
                  </div>

                  {/* Row 3 */}
                  <div
                    className="inq-2col"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "14px",
                    }}
                  >
                    <Field label="Country *" error={fieldErrors.country}>
                      <StyledInput
                        type="text"
                        autoComplete="country-name"
                        placeholder="Enter your country"
                        value={form.country}
                        onChange={set("country")}
                      />
                    </Field>
                    <Field label="Product Category">
                      <StyledSelect
                        value={form.category}
                        onChange={set("category")}
                      >
                        <option value="">Select Category</option>
                        {productCategories.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </StyledSelect>
                    </Field>
                  </div>

                  <Field label="Products Required *" error={fieldErrors.products}>
                    <StyledInput
                      type="text"
                      placeholder="e.g. Lavender Oil, Argan Oil, Custom Blend"
                      value={form.products}
                      onChange={set("products")}
                    />
                  </Field>

                  {/* Row 4 */}
                  <div
                    className="inq-2col"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "14px",
                    }}
                  >
                    <Field label="Quantity">
                      <StyledSelect
                        value={form.quantity}
                        onChange={set("quantity")}
                      >
                        <option value="">Select Quantity</option>
                        {quantities.map((q) => (
                          <option key={q}>{q}</option>
                        ))}
                      </StyledSelect>
                    </Field>
                    <Field label="Purpose *" error={fieldErrors.purpose}>
                      <StyledSelect
                        value={form.purpose}
                        onChange={set("purpose")}
                      >
                        <option value="">Select Purpose</option>
                        {purposes.map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </StyledSelect>
                    </Field>
                  </div>

                  <Field label="Message">
                    <StyledTextarea
                      placeholder="Special requirements, certifications needed, delivery timeline..."
                      value={form.message}
                      onChange={set("message")}
                    />
                  </Field>

                  {RECAPTCHA_SITE_KEY && (
                    <div style={{ marginBottom: "16px" }}>
                      <div ref={recaptchaRef} />
                      {captchaError && (
                        <span
                          style={{
                            display: "block",
                            marginTop: "6px",
                            fontSize: "11px",
                            color: "#c0392b",
                            fontFamily: "'Outfit', sans-serif",
                          }}
                        >
                          {captchaError}
                        </span>
                      )}
                    </div>
                  )}

                  {submitError && (
                    <span
                      style={{
                        display: "block",
                        marginBottom: "12px",
                        fontSize: "12px",
                        color: "#c0392b",
                        fontFamily: "'Outfit', sans-serif",
                        lineHeight: 1.6,
                      }}
                    >
                      {submitError}
                    </span>
                  )}

                  <button
                    onClick={handleSubmit}
                    disabled={submitting}
                    style={{
                      width: "100%",
                      padding: "13px",
                      backgroundColor: "var(--color-dark-brown)",
                      color: "#fff",
                      border: "none",
                      fontFamily: "'Outfit', sans-serif",
                      fontSize: "13px",
                      fontWeight: 700,
                      cursor: submitting ? "wait" : "pointer",
                      opacity: submitting ? 0.7 : 1,
                      letterSpacing: "0.5px",
                      transition: "opacity 0.2s, transform 0.2s",
                      borderRadius: "3px",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.opacity = "0.88";
                      e.currentTarget.style.transform = "translateY(-1px)";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.opacity = "1";
                      e.currentTarget.style.transform = "translateY(0)";
                    }}
                  >
                    {submitting ? "Submitting…" : "Submit"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
