import { expect, test } from "bun:test";
import { normalizePersistedAgentMessage as normalize } from "../src/api/agentMessages";

const base = { id: 1, role: "assistant", created_at: "" };

test("text stays literal, including JSON-looking text and large numbers", () => {
    for (const text of ["null", "1.0", "12345678901234567890", '{"error":"x","code":5}', "[1, 2]", "  formatted\n"]) {
        expect(normalize({ ...base, content: text }).text).toBe(text);
        expect(normalize({ ...base, parts: [{ type: "text", content: text }] }).text).toBe(text);
    }
    expect(normalize({ ...base, parts: [{ type: "text", content: { value: "hello" } }] }).text).toBe("hello");
});

test("tool parts preserve primitive results and unwrap structured output", () => {
    for (const [content, text] of [["done", "done"], ['{"output":"done"}', "done"], [null, ""], [false, "false"], [0, "0"]] as const) {
        expect(normalize({ ...base, parts: [{ type: "tool_result", content }] })).toEqual({
            type: "tool_result", toolName: "Tool Result", text,
        });
    }
    const content = { name: "read", input: { path: "example" } };
    expect(normalize({ ...base, parts: [{ type: "tool_call", content }] })).toEqual({
        type: "tool_call", toolName: "read", text: '{"path":"example"}',
    });
});

test("tool text resembling a JSON scalar retains its spelling", () => {
    for (const content of ["12345678901234567890", "1.0", "null"]) {
        expect(normalize({ ...base, parts: [{ type: "tool_result", content }] }).text).toBe(content);
    }
});
