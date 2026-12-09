import { useEffect, useState } from "react";
import { fallbackUserInitial } from "../lib/appearance";
import { useAppStore } from "../store";

function colorFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  const hues = [210, 265, 320, 15, 40, 90, 140, 175];
  const hue = hues[Math.abs(hash) % hues.length];
  return `hsl(${hue} 55% 45%)`;
}

function initial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed[0]!.toUpperCase() : "?";
}

const SIZE_CLASSES: Record<"sm" | "md" | "lg" | "rail", string> = {
  sm: "h-6 w-6 text-[11px]",
  md: "h-8 w-8 text-xs",
  lg: "h-12 w-12 text-base",
  rail: "h-11 w-11 text-sm",
};

/**
 * Renders `profile.png` from the agent's MemFS root when present, falling back
 * to the deterministic letter tile. Read-only.
 */
export function AgentAvatar({
  id,
  name,
  size = "md",
  className = "",
}: {
  id: string;
  name: string;
  size?: "sm" | "md" | "lg" | "rail";
  className?: string;
}) {
  const avatarUrl = useAppStore((state) => state.agentAvatars[id]);
  const loadAgentAvatar = useAppStore((state) => state.loadAgentAvatar);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (avatarUrl === undefined) {
      void loadAgentAvatar(id);
    }
  }, [id, avatarUrl, loadAgentAvatar]);

  const dims = SIZE_CLASSES[size];
  if (avatarUrl && avatarUrl !== failedUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        decoding="async"
        onError={() => setFailedUrl(avatarUrl)}
        className={`${dims} shrink-0 rounded-full object-cover ${className}`.trim()}
      />
    );
  }

  return (
    <span
      className={`${dims} flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${className}`.trim()}
      style={{ backgroundColor: colorFor(name) }}
    >
      {initial(name)}
    </span>
  );
}

/**
 * Local 44px circular avatar for the user. Uses `userPictureUrl` when set,
 * otherwise falls back to the user's initial (or "Y") on the accent colour.
 */
export function UserAvatar({
  className = "",
  fallbackName,
}: {
  className?: string;
  fallbackName?: string | null;
}) {
  const userPictureUrl = useAppStore((state) => state.appearancePreferences.userPictureUrl);
  const userName = useAppStore((state) => state.appearancePreferences.userName);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (userPictureUrl && userPictureUrl !== failedUrl) {
    return (
      <img
        src={userPictureUrl}
        alt="You"
        decoding="async"
        onError={() => setFailedUrl(userPictureUrl)}
        className={`h-8 w-8 shrink-0 rounded-full object-cover ${className}`.trim()}
      />
    );
  }

  const displayName = userName?.trim() ? userName : fallbackName;

  return (
    <span
      aria-label="You"
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-brand-content ${className}`.trim()}
    >
      {fallbackUserInitial(displayName)}
    </span>
  );
}
