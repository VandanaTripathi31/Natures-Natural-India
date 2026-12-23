import { Suspense } from "react";
import { notFound, permanentRedirect } from "next/navigation";
import { getBlogBySlug, getRelatedBlogs } from "../../../src/services/blogService";
import BlogDetailView from "../../../src/components/blog/BlogDetailView";
import { CategoryPageSkeleton } from "../../../src/components/ui/CatalogSkeletons";

async function resolveBlog(slug) {
  try {
    return await getBlogBySlug(slug);
  } catch {
    return null;
  }
}

// When a post's slug was changed in the admin, the API answers the old slug
// with 404 + { redirectTo: <current slug> }. Returns that slug, or null.
async function findMovedSlug(slug) {
  try {
    await getBlogBySlug(slug);
    return null;
  } catch (error) {
    const target = error?.response?.data?.redirectTo;
    return typeof target === "string" && target && target !== slug ? target : null;
  }
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const blog = await resolveBlog(slug);
  if (!blog) return { title: "Article Not Found | Natures Natural India" };

  return {
    title: blog.metaTitle || blog.title,
    description: blog.metaDescription || blog.excerpt,
    keywords: blog.metaKeywords
      ? blog.metaKeywords.split(",").map((k) => k.trim())
      : undefined,
    alternates: { canonical: `/blog/${blog.slug}` },
    openGraph: {
      title: blog.metaTitle || blog.title,
      description: blog.metaDescription || blog.excerpt,
      type: "article",
      url: `/blog/${blog.slug}`,
      images: blog.image ? [blog.image] : undefined,
      publishedTime: blog.publishedAt,
    },
  };
}

export default async function BlogDetailPage({ params }) {
  const { slug } = await params;
  const blog = await resolveBlog(slug);
  if (!blog) {
    const movedTo = await findMovedSlug(slug);
    if (movedTo) permanentRedirect(`/blog/${encodeURIComponent(movedTo)}`);
    notFound();
  }

  const related = await getRelatedBlogs(slug).catch(() => []);

  return (
    <Suspense fallback={<CategoryPageSkeleton />}>
      <BlogDetailView blog={blog} related={related} />
    </Suspense>
  );
}
