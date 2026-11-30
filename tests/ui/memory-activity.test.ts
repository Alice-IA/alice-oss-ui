import { describe, expect, it } from "vitest";
import {
  ACTIVITY_WEEKS,
  DAYS_PER_WEEK,
  buildActivityGrid,
  commitRegionFromMessage,
  formatActivityTooltip,
  groupCommitsByDay,
  localDateKey,
} from "../../src/ui/lib/memory-activity";
import type { MemoryActivityCommit } from "../../src/ui/types";

describe("memory-activity", () => {
  it("buckets a late-evening local timestamp onto its local calendar day rather than UTC", () => {
    // Construct 23:30 in the machine's local timezone on 2026-11-21.
    const lateLocal = new Date(2026, 10, 21, 23, 30, 0);
    const isoUtc = lateLocal.toISOString();
    expect(localDateKey(isoUtc)).toBe("2026-11-21");

    const now = new Date(2026, 10, 29, 12, 0, 0);
    const commits: MemoryActivityCommit[] = [
      { sha: "1", message: "memory: late edit", timestamp: isoUtc, author_name: "Alice" },
    ];
    const grid = buildActivityGrid(commits, now);
    const cell = grid.weeks.flat().find((c) => c.dateKey === "2026-11-21");
    expect(cell?.count).toBe(1);
    const nextDayCell = grid.weeks.flat().find((c) => c.dateKey === "2026-11-22");
    expect(nextDayCell?.count).toBe(0);
  });

  it("builds a 26-week × 7-day grid ending on today with derived summary counts", () => {
    const now = new Date(2026, 10, 29, 15, 0, 0); // Sunday Nov 29, 2026
    const emptyGrid = buildActivityGrid([], now);
    expect(emptyGrid.weeks).toHaveLength(ACTIVITY_WEEKS);
    for (const week of emptyGrid.weeks) {
      expect(week).toHaveLength(DAYS_PER_WEEK);
    }
    expect(emptyGrid.endDateKey).toBe("2026-11-29");
    expect(emptyGrid.totalChanges).toBe(0);
    expect(emptyGrid.coveredDays).toBe(26 * 7);

    const commits: MemoryActivityCommit[] = [
      { sha: "a", message: "memory: one", timestamp: new Date(2026, 10, 29, 10, 0).toISOString(), author_name: "Alice" },
      { sha: "b", message: "skills: two", timestamp: new Date(2026, 10, 29, 14, 0).toISOString(), author_name: "Alice" },
      { sha: "c", message: "projects: three", timestamp: new Date(2026, 10, 20, 9, 0).toISOString(), author_name: "Alice" },
      // Commit older than 26 weeks should not be included in the 6-month grid total.
      { sha: "old", message: "memory: ancient", timestamp: new Date(2025, 0, 1, 12, 0).toISOString(), author_name: "Alice" },
    ];
    const grid = buildActivityGrid(commits, now);
    const sumOfCells = grid.weeks
      .flat()
      .filter((c) => !c.isFuture)
      .reduce((acc, c) => acc + c.count, 0);

    expect(grid.totalChanges).toBe(3);
    expect(sumOfCells).toBe(grid.totalChanges);

    const todayCell = grid.weeks.flat().find((c) => c.dateKey === "2026-11-29")!;
    expect(todayCell.count).toBe(2);
    expect(todayCell.level).toBeGreaterThan(0);
    expect(formatActivityTooltip(todayCell)).toBe("29 Nov · 2 changes");

    const emptyCell = grid.weeks.flat().find((c) => c.dateKey === "2026-11-28")!;
    expect(emptyCell.count).toBe(0);
    expect(emptyCell.level).toBe(0);
    expect(formatActivityTooltip(emptyCell)).toBe("28 Nov · No changes");
  });

  it("derives commit region from message prefixes and falls back to neutral", () => {
    expect(commitRegionFromMessage("memory: record user preference")).toBe("core");
    expect(commitRegionFromMessage("core: update identity")).toBe("core");
    expect(commitRegionFromMessage("conduct: refine style")).toBe("core");
    expect(commitRegionFromMessage("persona: tone adjustment")).toBe("core");
    expect(commitRegionFromMessage("human: timezone")).toBe("core");
    expect(commitRegionFromMessage("skills: add pdf generator")).toBe("skills");
    expect(commitRegionFromMessage("projects: milestone update")).toBe("reference");
    expect(commitRegionFromMessage("reference: add API notes")).toBe("reference");
    expect(commitRegionFromMessage("marca: exploración de logotipo")).toBe("neutral");
    expect(commitRegionFromMessage("Edit notes.md in Alice Desktop")).toBe("neutral");
  });

  it("counts dreams strictly from Reflection Subagent author_name within the 26-week window", () => {
    const now = new Date(2026, 10, 29, 12, 0, 0);
    const grid = buildActivityGrid(
      [
        {
          sha: "r1",
          message: "feat(reflection): consolidate context",
          timestamp: new Date(2026, 10, 10, 12, 0).toISOString(),
          author_name: "Reflection Subagent",
        },
        {
          sha: "u1",
          message: "memory: mention reflection in normal commit",
          timestamp: new Date(2026, 10, 11, 12, 0).toISOString(),
          author_name: "Alice v1",
        },
      ],
      now,
    );
    expect(grid.totalChanges).toBe(2);
    expect(grid.dreamCount).toBe(1);
  });

  it("groups commits by local day most recent first", () => {
    const now = new Date(2026, 10, 29, 18, 0, 0);
    const groups = groupCommitsByDay(
      [
        { sha: "1", message: "memory: earlier", timestamp: new Date(2026, 10, 28, 12, 0).toISOString(), author_name: "A" },
        { sha: "2", message: "skills: latest", timestamp: new Date(2026, 10, 29, 17, 0).toISOString(), author_name: "A" },
      ],
      now,
    );
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday"]);
    expect(groups[0]?.commits[0]?.sha).toBe("2");
    expect(groups[1]?.commits[0]?.sha).toBe("1");
  });
});
