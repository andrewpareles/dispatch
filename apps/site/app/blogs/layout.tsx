import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./blog.module.css";

export default function BlogLayout({ children }: { children: ReactNode }) {
  return (
    <main className={styles.shell}>
      <nav className={styles.navigation} aria-label="Blog navigation">
        <Link href="/">Dispatch</Link>
        <Link href="/blogs">Blog</Link>
      </nav>
      {children}
    </main>
  );
}
