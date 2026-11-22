import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import { tokenize, type HunkData, type HunkTokens, type TokenNode } from "react-diff-view";

type Parser = Awaited<ReturnType<LanguageDescription["load"]>>["language"]["parser"];

/**
 * Colors a file's changed lines by its language, as the Files tab's editor does (CodeMirror's
 * parser, its tok-… classes); null for a file whose language it doesn't know. Loaded with the
 * first file shown, as the editor's languages are.
 */
export async function highlighterFor(name: string): Promise<((hunks: HunkData[]) => HunkTokens) | null> {
  const description = LanguageDescription.matchFilename(languages, name);
  if (!description) return null;
  const { parser } = (await description.load()).language;
  // react-diff-view asks refractor for the tokens; this answers in its shape.
  const refractor = { highlight: (text: string) => tokens(parser, text) };
  return (hunks) => tokenize(hunks, { highlight: true, refractor: refractor as never, language: name });
}

/** The text as spans with the classes of their syntax, the text between them, and its line breaks. */
function tokens(parser: Parser, text: string): TokenNode[] {
  const out: TokenNode[] = [];
  highlightCode(
    text,
    parser.parse(text),
    classHighlighter,
    (code, classes) =>
      out.push(
        classes
          ? { type: "element", tagName: "span", properties: { className: classes.split(" ") }, children: [{ type: "text", value: code }] }
          : { type: "text", value: code },
      ),
    () => out.push({ type: "text", value: "\n" }),
  );
  return out;
}
