"use client";

import "@mantine/core/styles.layer.css";
import "@/antd.css";

import { Button, MantineProvider } from "@mantine/core";
import { useEffect } from "react";

import { StatusScreen } from "@/modules/ui/components/status-screen";
import { cssVariablesResolver, theme } from "@/theme";

// Renders without the root layout or locale providers, so copy is bilingual.
export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="vi">
      <body>
        <title>Đã xảy ra lỗi / Something went wrong</title>
        <MantineProvider
          theme={theme}
          cssVariablesResolver={cssVariablesResolver}
          defaultColorScheme="light"
        >
          <StatusScreen
            title="Đã xảy ra lỗi / Something went wrong"
            homeLabel="Trang chủ / Home"
            action={
              <Button onClick={() => retry()}>Thử lại / Try again</Button>
            }
          />
        </MantineProvider>
      </body>
    </html>
  );
}
