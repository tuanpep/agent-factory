import { Avatar } from "@mantine/core";

/** Initials on a color derived from the name, so each agent looks the same everywhere. */
export function AgentAvatar({
  name,
  size = 24,
}: {
  name: string;
  size?: number;
}) {
  return <Avatar name={name} color="initials" size={size} radius="xl" />;
}
