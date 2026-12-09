import posthog from "posthog-js";

// PostHog (US Cloud), on the deployed site only: a pageview as each page opens (the blog's too, as Next.js moves between them),
// when it's left, and clicks; sent through the site's own /ingest (next.config.ts), so blockers that drop PostHog's own address
// let them through. The project's token is public: it's in every page that loads PostHog. An org's invite link
// (/join/<token>) is a secret: nothing from an invite page reaches PostHog. It isn't started on one, and an event with one
// anywhere in it (a page left for one, its address in a recording) isn't sent.
if (process.env.NODE_ENV === "production" && !window.location.pathname.startsWith("/join/")) {
  posthog.init("phc_o3UHwx4BQsSnYWnQiKaoynfBZaGtgAo448XjwxpuGWXh", {
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    defaults: "2026-08-30",
    before_send: (event) => (event && JSON.stringify(event).includes("/join/") ? null : event),
  });
}
