import { expect, test } from "bun:test";
import {
    $collapsedDiffFiles, $diffViewMode, $diffWhitespaceMode,
    $editorFontSize, $editorTheme, $editorVimMode,
    configureStorage, createPersistentAtom, setCollapsedDiffFile, setDiffViewMode,
} from "../src/stores";

function backend(entries: Record<string, string>) {
    const values = new Map(Object.entries(entries));
    const writes: string[] = [];
    return {
        values, writes,
        getItem: (key: string) => values.get(key) ?? null,
        setItem(key: string, value: string) {
            writes.push(key);
            values.set(key, value);
        },
        removeItem: (key: string) => { values.delete(key); },
    };
}

test("late configuration loads stored preferences without writing them back", () => {
    const custom = createPersistentAtom("custom", 7);
    const saved = backend({
        "jjhub.editor.font_size": "18",
        "jjhub.editor.vim_mode": "true",
        "jjhub.editor.theme": '"jjhub-light"',
        "jjhub.diff.view-mode": "split",
        "jjhub.diff.whitespace": "ignore",
        "jjhub.diff.collapsed-files": '{"first":true}',
        custom: "0",
    });
    configureStorage(saved);
    expect($editorFontSize.get()).toBe(18);
    expect($editorVimMode.get()).toBe(true);
    expect($editorTheme.get()).toBe("jjhub-light");
    expect($diffViewMode.get()).toBe("split");
    expect($diffWhitespaceMode.get()).toBe("ignore");
    expect(custom.get()).toBe(0);
    expect(saved.writes).toEqual([]);

    setCollapsedDiffFile("second", false);
    expect(JSON.parse(saved.values.get("jjhub.diff.collapsed-files")!)).toEqual({ first: true, second: false });
    setDiffViewMode("unified");
    expect(saved.values.get("jjhub.diff.view-mode")).toBe("unified");
    $editorFontSize.set(20);
    expect(saved.values.get("jjhub.editor.font_size")).toBe("20");

    const next = backend({ "jjhub.editor.font_size": "invalid" });
    configureStorage(next);
    expect($editorFontSize.get()).toBe(13);
    expect($collapsedDiffFiles.get()).toEqual({});
    expect($editorVimMode.get()).toBe(false);
    expect($diffWhitespaceMode.get()).toBe("show");
    expect(custom.get()).toBe(7);
    expect(next.writes).toEqual([]);
    setCollapsedDiffFile("third", true);
    expect(next.values.get("jjhub.diff.collapsed-files")).toBe('{"third":true}');
    expect(saved.writes).toHaveLength(3);
    configureStorage(backend({}));
});
