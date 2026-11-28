/* eslint-disable @next/next/no-img-element -- original media is served without image proxy costs */
import { PostDate } from "./PostDate";
import { ArtifactVideo } from "./ArtifactVideo";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isEssay, isArtifactDirectory, directoryPath, canonicalPath, encodePath, inventory, mediaURL, readDocument } from "@/lib/workspace.mjs";
import { WorkspaceMarkdown } from "./WorkspaceMarkdown";
import { SiteAnchor } from "./SiteAnchor";
import styles from "./GhostEssay.module.css";
import headingStyles from "./EssayHeading.module.css";

export function DirectoryContent({ directory }: { directory: string }) {
  const { files, directories } = inventory();
  if (!directories.has(directory)) notFound();
  const source = directory + "/README.md";
  const doc = readDocument(source);
  if (doc?.video) return <><PostDate date={doc.date} /><h1>{doc.title}</h1><ArtifactVideo file={doc.video} title={doc.title} /><WorkspaceMarkdown source={source} markdown={doc.markdown.replace(/^\s*# [^\n]+/, "")} /></>;
  if (doc) return <WorkspaceMarkdown className={isArtifactDirectory(directory) ? `${styles.body} ${headingStyles.readme}` : undefined} source={source} markdown={doc.markdown} />;

  const prefix = directory + "/";
  const children = [
    ...[...directories].filter(item => item.startsWith(prefix) && !item.slice(prefix.length).includes("/"))
      .map(item => ({ title: item.slice(prefix.length) + "/", href: directoryPath(item) })),
    ...[...files.keys()].filter(item => item.startsWith(prefix) && !item.slice(prefix.length).includes("/"))
      .map(item => ({ title: readDocument(item)?.title ?? item.slice(prefix.length), href: canonicalPath(item) })),
  ].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  return <>
    <h1>{directory.split("/").at(-1)}</h1>
    {children.length > 0 && <ul className={styles.files} aria-label="directory contents">{children.map(child => <li key={child.href}><Link href={child.href}>{child.title}</Link></li>)}</ul>}
  </>;
}

export function WorkspacePage({ source, directory = false }: { source: string; directory?: boolean }) {
  if (directory) {
    const path = source.replace(/\/README\.md$/, "");
    return <main className={styles.page}>
      <div className={styles.body}><DirectoryContent directory={path} /></div>
      {isArtifactDirectory(path) && <footer className={styles.directoryNote}>
        this artifact is a directory. <SiteAnchor href={`https://github.com/koopuluri/self/tree/main${encodePath(path)}`}>view on GitHub</SiteAnchor>.
      </footer>}
    </main>;
  }
  const entry = inventory().files.get(source);
  if (!entry) notFound();
  const parent = source.split("/").slice(0, -1).join("/");
  if (entry.kind === "media") {
    const url = mediaURL(source);
    return <main className={styles.page}><div className={styles.body}>
      <a href={directoryPath(parent)}>{parent}/</a><h1>{source.split("/").at(-1)}</h1>
      {/\.(png|jpe?g|webp|gif|svg)$/i.test(source) && <img src={url} alt={source.split("/").at(-1)} />}
      {/\.(mp4|webm|mov|m4v)$/i.test(source) && <video className={styles.video} src={url} controls playsInline preload="metadata" />}
      {/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(source) && <audio src={url} controls preload="metadata" />}
      <SiteAnchor href={url}>open original</SiteAnchor>
    </div></main>;
  }
  const doc = readDocument(source);
  if (!doc) notFound();
  return <main className={styles.page}><article>
    {isEssay(source) ? (doc.date && <p className={styles.postDate}><PostDate date={doc.date} /></p>) : <p className={styles.breadcrumb}><Link href={directoryPath(parent)}>{parent || "self"}/</Link></p>}
    {doc.code !== undefined ? <div className={styles.body}><h1>{doc.title}</h1><pre><code>{doc.code}</code></pre></div> : <WorkspaceMarkdown source={source} markdown={doc.markdown} />}
  </article></main>;
}
