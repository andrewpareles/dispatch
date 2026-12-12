"use client";

import Link from "next/link";
import { REPO } from "../lib/github";
import { clicked, useDownload } from "./downloads";
import Stardust from "./mark";

/**
 * The site's footer, on every page (layout.tsx): the cube as stardust (mark.tsx), which dissolves into a galaxy and back when
 * clicked; the site's links, in two; and under them, the copyright and the license (the repo's LICENSE). year: the year it's
 * built in, from the server, so the page as sent and as it hydrates agree.
 */
export default function SiteFooter({ year }: { year: number }) {
  const download = useDownload();
  return (
    <footer className="site-footer">
      <div className="site-column">
        <div className="site-footer-main">
          <Stardust />
          <nav className="site-footer-nav" aria-label="Footer">
            <div>
              <h2>Product</h2>
              <ul>
                <li>
                  <a href={download.href} onClick={download.onClick}>
                    Download
                  </a>
                </li>
                <li>
                  <Link href="/enterprise">Enterprise</Link>
                </li>
                <li>
                  <a href={`${REPO}/releases`}>Releases</a>
                </li>
              </ul>
            </div>
            <div>
              <h2>Resources</h2>
              <ul>
                <li>
                  <Link href="/blogs">Blog</Link>
                </li>
                <li>
                  <a href={REPO} onClick={() => clicked("github_clicked")}>
                    GitHub
                  </a>
                </li>
                <li>
                  <Link href="/enterprise#contact">Contact</Link>
                </li>
              </ul>
            </div>
          </nav>
        </div>
        <div className="site-footer-legal">
          <span>© {year} Glass Devtools, Inc.</span>
          <a href={`${REPO}/blob/main/LICENSE`}>MIT License</a>
        </div>
      </div>
    </footer>
  );
}
