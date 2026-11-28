import Link from 'next/link';
import Markdown from 'react-markdown';
import { postOpening } from '@/lib/post-opening.mjs';
import { canonicalPath, essaySources, inventory, isArtifactDirectory, readDocument } from '@/lib/workspace.mjs';
import styles from './page.module.css';
import markdownStyles from '@/components/GhostEssay.module.css';

export const dynamic = 'error';
export const metadata = { title: { absolute: 'karthik uppuluri' }, alternates: { canonical: '/' } };

export default function Page() {
  const sources = [...essaySources(), ...[...inventory().directories].filter(isArtifactDirectory).map(d => d + '/README.md').filter(s => readDocument(s)?.video)];
  const docs = sources.map(source => readDocument(source)!).sort((a,b) => (Date.parse(b.date ?? '') || 0) - (Date.parse(a.date ?? '') || 0) || a.source.localeCompare(b.source));
  return <section className={markdownStyles.body}>
    <h1>expressions</h1>
    <div className={styles.entries}>{docs.map(doc => {
      const url = canonicalPath(doc.source);
      return <Link href={url} key={url}><Markdown allowedElements={['em', 'strong', 'code', 'img']} unwrapDisallowed components={{ img: ({alt}) => <>{alt}</> }}>{postOpening(doc.markdown)}</Markdown></Link>;
    })}</div>
  </section>;
}
