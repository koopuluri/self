import { inventory, mediaURL } from '@/lib/workspace.mjs';
import styles from './ArtifactVideo.module.css';

export function ArtifactVideo({ file, title }: { file: string; title: string }) {
  const source = '<3/stream/assets/' + file;
  const available = /^[\w.-]+\.mp4$/.test(file) && inventory().files.has(source) && (process.env.NODE_ENV === 'development' || !!process.env.NEXT_PUBLIC_SELF_MEDIA_ORIGIN);
  return available ? <video className={styles.player} src={mediaURL(source)} aria-label={title} controls playsInline preload="metadata" /> : <p className={styles.note}>video not available yet.</p>;
}
