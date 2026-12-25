"use client";

import "./landing.css";

import { useEffect } from "react";

// Replaces the root layout, so it has no translations and shows both languages.
export default function GlobalError({ error }: { error: Error }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body>
        <main className="status">
          <title>Something went wrong | Yellow Duck</title>
          <h1>Something went wrong</h1>
          <p>
            Reload the page to try again.{" "}
            <span lang="vi">Đã xảy ra lỗi. Hãy tải lại trang.</span>
          </p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload / <span lang="vi">Tải lại</span>
          </button>
        </main>
      </body>
    </html>
  );
}
