"use client";

import { ConnectFlow } from "@xone/contracts/connect-flow";
import type { Connection } from "@xone/contracts/connection";
import { RunConnection } from "@xone/ui/components/run-connection";
import { RunConnectionControls } from "@xone/ui/components/run-connection-controls";

import { client } from "@/modules/auth/client";

/** Asks the user to connect one toolbox auth scheme before the paused tool call can run. */
export function ConnectPrompt({ request }: { request: Connection.Request }) {
  return (
    <RunConnection
      toolbox={request.toolbox}
      load={() => client.wait.settled(request.id)}
    >
      <RunConnectionControls
        onConnect={async () =>
          window.location.assign(await ConnectFlow.startOAuth(request))
        }
        onSave={(value) => ConnectFlow.saveSecret(request, value)}
        isUnsupported={ConnectFlow.isOAuthUnsupported}
      />
    </RunConnection>
  );
}
