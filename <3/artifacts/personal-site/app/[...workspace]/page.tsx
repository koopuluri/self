import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageEntries, isEssay, directoryPath, readDocument, encodePath } from "@/lib/workspace.mjs";
import { WorkspacePage } from "@/components/WorkspacePage";
import { EssayHeading } from "@/components/EssayHeading";
import { getPostSlugs, getPostMeta } from "@/lib/posts";
import { socialMetadata } from "@/lib/social-metadata";

type Params = { workspace: string[] };
export const dynamic = "error";
export const dynamicParams = false;
const reserved = new Set(["<3", "π", "$", "api", "social", "videos"]);
function routeKey(segments: string[]) {
  const raw = encodePath(segments.join("/"));
  if (entries().has(raw)) return raw;
  return encodePath(segments.map(segment => { try { return decodeURIComponent(segment); } catch { return segment; } }).join("/"));
}
function entries() {
  return pageEntries(undefined, [...reserved, "ai", "stock", "personal-manifesto", "design-principles", "personal-token", ...getPostSlugs()]);
}
export function generateStaticParams(): Params[] {
  return [...entries().keys()].filter(url => !reserved.has(decodeURIComponent(url.slice(1))))
    .map(url => ({ workspace: url.slice(1).split("/").map(decodeURIComponent) }))
    .concat(getPostSlugs().map(slug => ({ workspace: [slug] })));
}
export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { workspace } = await params;
  const url = routeKey(workspace);
  const item = entries().get(url);
  const doc = item ? readDocument(item.source) : null;
  const historical = workspace.length === 1 ? getPostMeta(workspace[0]) : null;
  const title = doc?.title ?? historical?.title ?? workspace.at(-1)!;
  const essay = (item && isEssay(item.source)) || !!historical;
  const canonical = item?.directory ? directoryPath(item.source.replace(/\/README\.md$/, "")) : url;
  return { title: { absolute: title }, alternates: { canonical },
    ...socialMetadata({ title, path: canonical, image: essay ? `essay-${workspace[0]}` : "home", type: essay ? "article" : "website" }) };
}
export default async function Page({ params }: { params: Promise<Params> }) {
  const { workspace } = await params;
  const item = entries().get(routeKey(workspace));
  if (item) return <WorkspacePage source={item.source} directory={item.directory} />;
  const slug = workspace[0];
  const meta = workspace.length === 1 && getPostSlugs().includes(slug) ? getPostMeta(slug) : null;
  if (!meta) notFound();
  const { default: Content } = await import(`@/posts/${slug}.mdx`);
  return <main className="page essay-page"><EssayHeading title={meta.title} date={meta.date} /><article className="essay-body reveal"><Content /></article></main>;
}
