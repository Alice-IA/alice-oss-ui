import { describe, expect, it } from "vitest";
import {
  filterCollectionSkills,
  isCollectionSkillInstalled,
  sanitizeSkillFolderName,
  skillInitial,
} from "../../src/ui/lib/skills";
import type { CollectionSkill, InstalledSkill } from "../../src/ui/types";

const makeCollectionItem = (overrides: Partial<CollectionSkill> = {}): CollectionSkill => ({
  id: "tools/pdf",
  category: "tools",
  folderName: "pdf",
  repoPath: "tools/pdf",
  url: "https://github.com/letta-ai/skills/tree/main/tools/pdf",
  name: "pdf",
  description: "Read and create PDFs",
  fileCount: 3,
  ...overrides,
});

describe("skills UI helpers", () => {
  it("extracts uppercase initials for the letter tile", () => {
    expect(skillInitial("weather")).toBe("W");
    expect(skillInitial(" 1password")).toBe("1");
    expect(skillInitial("")).toBe("?");
  });

  it("matches collection skills against installed MemFS skills by name or folder", () => {
    const installed: InstalledSkill[] = [
      {
        name: "setting-profile-images",
        description: "Sets profile image",
        path: "skills/setting-profile-images/SKILL.md",
        size: 120,
        fileCount: 2,
      },
      {
        name: "Letta Conversations API",
        description: "Manage threads",
        path: "skills/letta-conversations-api/SKILL.md",
        size: 200,
        fileCount: 4,
      },
    ];

    expect(
      isCollectionSkillInstalled(
        makeCollectionItem({
          id: "letta/setting-profile-images",
          category: "letta",
          folderName: "setting-profile-images",
          name: "setting-profile-images",
        }),
        installed,
      ),
    ).toBe(true);

    expect(
      isCollectionSkillInstalled(
        makeCollectionItem({
          id: "letta/conversations",
          category: "letta",
          folderName: "conversations",
          name: "Letta Conversations API",
        }),
        installed,
      ),
    ).toBe(true);

    // Folder match even when frontmatter display name differs
    expect(
      isCollectionSkillInstalled(
        makeCollectionItem({
          id: "letta/conversations",
          category: "letta",
          folderName: "conversations",
          name: "Different Display Name",
        }),
        [
          {
            name: "conversations",
            description: "Threads",
            path: "skills/conversations/SKILL.md",
            size: 100,
          },
        ],
      ),
    ).toBe(true);

    expect(
      isCollectionSkillInstalled(
        makeCollectionItem({
          id: "tools/github",
          folderName: "github",
          name: "github",
        }),
        installed,
      ),
    ).toBe(false);
  });

  it("sanitizes folder names cleanly", () => {
    expect(sanitizeSkillFolderName("Letta Conversations API", "conversations")).toBe(
      "letta-conversations-api",
    );
    expect(sanitizeSkillFolderName("..", "pdf")).toBe("pdf");
  });

  it("filters collection skills case-insensitively across name, description, folder, and category", () => {
    const items: CollectionSkill[] = [
      makeCollectionItem({
        id: "tools/pdf",
        category: "tools",
        folderName: "pdf",
        name: "pdf",
        description: "Extract text from PDF files",
      }),
      makeCollectionItem({
        id: "letta/conversations",
        category: "letta",
        folderName: "conversations",
        name: "Letta Conversations API",
        description: "Manage isolated message threads",
      }),
    ];

    expect(filterCollectionSkills(items, "")).toHaveLength(2);
    expect(filterCollectionSkills(items, "THREAD").map((i) => i.id)).toEqual([
      "letta/conversations",
    ]);
    expect(filterCollectionSkills(items, "pdf").map((i) => i.id)).toEqual(["tools/pdf"]);
  });
});
