import {
  CalendarIcon,
  ClockIcon,
  CodeIcon,
  FileIcon,
  FolderIcon,
  HeartIcon,
  LightbulbIcon,
  MemoryIcon,
  PlugIcon,
  ShieldIcon,
  SkillsIcon,
  SparkIcon,
  StarIcon,
  UsersIcon,
} from "./icons";

type IconComponent = (props: { className?: string }) => React.ReactElement;

/**
 * Curated line icons a conversation can wear. Kept to a small set on purpose:
 * a long grid turns picking an icon into a browsing session, and the point is
 * to tell a handful of threads apart at a glance.
 */
export const CONVERSATION_ICONS: Array<{ id: string; label: string; Icon: IconComponent }> = [
  { id: "chat", label: "Chat", Icon: SparkIcon },
  { id: "work", label: "Work", Icon: FolderIcon },
  { id: "code", label: "Code", Icon: CodeIcon },
  { id: "ideas", label: "Ideas", Icon: LightbulbIcon },
  { id: "memory", label: "Memory", Icon: MemoryIcon },
  { id: "skills", label: "Skills", Icon: SkillsIcon },
  { id: "schedule", label: "Schedule", Icon: ClockIcon },
  { id: "calendar", label: "Calendar", Icon: CalendarIcon },
  { id: "files", label: "Files", Icon: FileIcon },
  { id: "connectors", label: "Connectors", Icon: PlugIcon },
  { id: "security", label: "Security", Icon: ShieldIcon },
  { id: "people", label: "People", Icon: UsersIcon },
  { id: "favourite", label: "Favourite", Icon: StarIcon },
  { id: "care", label: "Care", Icon: HeartIcon },
];

const ICON_PREFIX = "icon:";

/** Stored value -> the icon to draw, or null when there is nothing to draw. */
export function resolveConversationIcon(value: string | undefined): {
  Icon: IconComponent | null;
  emoji: string | null;
} {
  if (!value) return { Icon: null, emoji: null };
  if (value.startsWith(ICON_PREFIX)) {
    const id = value.slice(ICON_PREFIX.length);
    return { Icon: CONVERSATION_ICONS.find((entry) => entry.id === id)?.Icon ?? null, emoji: null };
  }
  return { Icon: null, emoji: value };
}

export function iconValue(id: string): string {
  return `${ICON_PREFIX}${id}`;
}

/** The icon a conversation wears in the sidebar and the chat header. */
export function ConversationIcon({
  value,
  className = "h-4 w-4 shrink-0",
}: {
  value: string | undefined;
  className?: string;
}) {
  const { Icon, emoji } = resolveConversationIcon(value);
  if (Icon) return <Icon className={className} />;
  if (emoji) {
    return (
      <span
        aria-hidden="true"
        className="shrink-0 text-center leading-none"
        style={{ fontSize: "0.85rem", width: "1rem" }}
      >
        {emoji}
      </span>
    );
  }
  return null;
}
