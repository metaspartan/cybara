export type IdePreviewKind = "code" | "markdown" | "image" | "svg" | "csv" | "binary";

export type IdeFileIconCategory =
  | "code"
  | "markup"
  | "style"
  | "data"
  | "config"
  | "doc"
  | "image"
  | "shell"
  | "database"
  | "lock"
  | "binary"
  | "text";

export interface IdeCommentSyntax {
  line?: string;
  blockStart?: string;
  blockEnd?: string;
}

export interface IdeFileDescriptor {
  label: string;
  prismLanguage: string;
  previewKind: IdePreviewKind;
  iconCategory: IdeFileIconCategory;
  commentSyntax: IdeCommentSyntax;
}

const SLASH_COMMENT: IdeCommentSyntax = { line: "//", blockStart: "/*", blockEnd: "*/" };
const HASH_COMMENT: IdeCommentSyntax = { line: "#" };
const DASH_COMMENT: IdeCommentSyntax = { line: "--", blockStart: "/*", blockEnd: "*/" };
const HTML_COMMENT: IdeCommentSyntax = { blockStart: "<!--", blockEnd: "-->" };
const CSS_COMMENT: IdeCommentSyntax = { blockStart: "/*", blockEnd: "*/" };
const SEMI_COMMENT: IdeCommentSyntax = { line: ";" };
const PERCENT_COMMENT: IdeCommentSyntax = { line: "%" };
const BAT_COMMENT: IdeCommentSyntax = { line: "REM" };
const NO_COMMENT: IdeCommentSyntax = {};

const EXTENSION_DESCRIPTORS: Record<string, IdeFileDescriptor> = {
  ".ts": {
    label: "TypeScript",
    prismLanguage: "typescript",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".tsx": {
    label: "TypeScript JSX",
    prismLanguage: "tsx",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".mts": {
    label: "TypeScript Module",
    prismLanguage: "typescript",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".cts": {
    label: "TypeScript CommonJS",
    prismLanguage: "typescript",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".js": {
    label: "JavaScript",
    prismLanguage: "javascript",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".jsx": {
    label: "JavaScript JSX",
    prismLanguage: "jsx",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".mjs": {
    label: "JavaScript Module",
    prismLanguage: "javascript",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".cjs": {
    label: "JavaScript CommonJS",
    prismLanguage: "javascript",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".py": {
    label: "Python",
    prismLanguage: "python",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: HASH_COMMENT,
  },
  ".pyi": {
    label: "Python Stub",
    prismLanguage: "python",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: HASH_COMMENT,
  },
  ".rs": {
    label: "Rust",
    prismLanguage: "rust",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".go": {
    label: "Go",
    prismLanguage: "go",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".java": {
    label: "Java",
    prismLanguage: "java",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".kt": {
    label: "Kotlin",
    prismLanguage: "kotlin",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".kts": {
    label: "Kotlin Script",
    prismLanguage: "kotlin",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".swift": {
    label: "Swift",
    prismLanguage: "swift",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".c": {
    label: "C",
    prismLanguage: "c",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".h": {
    label: "C/C++ Header",
    prismLanguage: "c",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".cc": {
    label: "C++",
    prismLanguage: "cpp",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".cpp": {
    label: "C++",
    prismLanguage: "cpp",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".cxx": {
    label: "C++",
    prismLanguage: "cpp",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".hpp": {
    label: "C++ Header",
    prismLanguage: "cpp",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".hh": {
    label: "C++ Header",
    prismLanguage: "cpp",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".cs": {
    label: "C#",
    prismLanguage: "csharp",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".rb": {
    label: "Ruby",
    prismLanguage: "ruby",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: HASH_COMMENT,
  },
  ".php": {
    label: "PHP",
    prismLanguage: "php",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".lua": {
    label: "Lua",
    prismLanguage: "lua",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: DASH_COMMENT,
  },
  ".zig": {
    label: "Zig",
    prismLanguage: "c",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".dart": {
    label: "Dart",
    prismLanguage: "dart",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".scala": {
    label: "Scala",
    prismLanguage: "scala",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".clj": {
    label: "Clojure",
    prismLanguage: "clojure",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SEMI_COMMENT,
  },
  ".cljs": {
    label: "ClojureScript",
    prismLanguage: "clojure",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SEMI_COMMENT,
  },
  ".ex": {
    label: "Elixir",
    prismLanguage: "elixir",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: HASH_COMMENT,
  },
  ".exs": {
    label: "Elixir Script",
    prismLanguage: "elixir",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: HASH_COMMENT,
  },
  ".erl": {
    label: "Erlang",
    prismLanguage: "erlang",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: PERCENT_COMMENT,
  },
  ".r": {
    label: "R",
    prismLanguage: "r",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: HASH_COMMENT,
  },
  ".vue": {
    label: "Vue",
    prismLanguage: "markup",
    previewKind: "code",
    iconCategory: "markup",
    commentSyntax: HTML_COMMENT,
  },
  ".svelte": {
    label: "Svelte",
    prismLanguage: "markup",
    previewKind: "code",
    iconCategory: "markup",
    commentSyntax: HTML_COMMENT,
  },
  ".astro": {
    label: "Astro",
    prismLanguage: "markup",
    previewKind: "code",
    iconCategory: "markup",
    commentSyntax: HTML_COMMENT,
  },
  ".html": {
    label: "HTML",
    prismLanguage: "markup",
    previewKind: "code",
    iconCategory: "markup",
    commentSyntax: HTML_COMMENT,
  },
  ".htm": {
    label: "HTML",
    prismLanguage: "markup",
    previewKind: "code",
    iconCategory: "markup",
    commentSyntax: HTML_COMMENT,
  },
  ".xml": {
    label: "XML",
    prismLanguage: "markup",
    previewKind: "code",
    iconCategory: "markup",
    commentSyntax: HTML_COMMENT,
  },
  ".plist": {
    label: "Property List",
    prismLanguage: "markup",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HTML_COMMENT,
  },
  ".svg": {
    label: "SVG",
    prismLanguage: "markup",
    previewKind: "svg",
    iconCategory: "image",
    commentSyntax: HTML_COMMENT,
  },
  ".css": {
    label: "CSS",
    prismLanguage: "css",
    previewKind: "code",
    iconCategory: "style",
    commentSyntax: CSS_COMMENT,
  },
  ".scss": {
    label: "SCSS",
    prismLanguage: "scss",
    previewKind: "code",
    iconCategory: "style",
    commentSyntax: SLASH_COMMENT,
  },
  ".sass": {
    label: "Sass",
    prismLanguage: "sass",
    previewKind: "code",
    iconCategory: "style",
    commentSyntax: SLASH_COMMENT,
  },
  ".less": {
    label: "Less",
    prismLanguage: "less",
    previewKind: "code",
    iconCategory: "style",
    commentSyntax: SLASH_COMMENT,
  },
  ".json": {
    label: "JSON",
    prismLanguage: "json",
    previewKind: "code",
    iconCategory: "data",
    commentSyntax: NO_COMMENT,
  },
  ".jsonc": {
    label: "JSON with Comments",
    prismLanguage: "json",
    previewKind: "code",
    iconCategory: "data",
    commentSyntax: SLASH_COMMENT,
  },
  ".json5": {
    label: "JSON5",
    prismLanguage: "json",
    previewKind: "code",
    iconCategory: "data",
    commentSyntax: SLASH_COMMENT,
  },
  ".yaml": {
    label: "YAML",
    prismLanguage: "yaml",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".yml": {
    label: "YAML",
    prismLanguage: "yaml",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".toml": {
    label: "TOML",
    prismLanguage: "toml",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".ini": {
    label: "INI",
    prismLanguage: "ini",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: SEMI_COMMENT,
  },
  ".conf": {
    label: "Config",
    prismLanguage: "ini",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".cfg": {
    label: "Config",
    prismLanguage: "ini",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".properties": {
    label: "Properties",
    prismLanguage: "properties",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".env": {
    label: "Environment",
    prismLanguage: "bash",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".sh": {
    label: "Shell",
    prismLanguage: "bash",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: HASH_COMMENT,
  },
  ".bash": {
    label: "Bash",
    prismLanguage: "bash",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: HASH_COMMENT,
  },
  ".zsh": {
    label: "Zsh",
    prismLanguage: "bash",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: HASH_COMMENT,
  },
  ".fish": {
    label: "Fish",
    prismLanguage: "bash",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: HASH_COMMENT,
  },
  ".ps1": {
    label: "PowerShell",
    prismLanguage: "powershell",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: HASH_COMMENT,
  },
  ".psm1": {
    label: "PowerShell Module",
    prismLanguage: "powershell",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: HASH_COMMENT,
  },
  ".bat": {
    label: "Batch",
    prismLanguage: "batch",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: BAT_COMMENT,
  },
  ".cmd": {
    label: "Batch",
    prismLanguage: "batch",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: BAT_COMMENT,
  },
  ".sql": {
    label: "SQL",
    prismLanguage: "sql",
    previewKind: "code",
    iconCategory: "database",
    commentSyntax: DASH_COMMENT,
  },
  ".graphql": {
    label: "GraphQL",
    prismLanguage: "graphql",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: HASH_COMMENT,
  },
  ".gql": {
    label: "GraphQL",
    prismLanguage: "graphql",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: HASH_COMMENT,
  },
  ".prisma": {
    label: "Prisma",
    prismLanguage: "graphql",
    previewKind: "code",
    iconCategory: "database",
    commentSyntax: SLASH_COMMENT,
  },
  ".proto": {
    label: "Protocol Buffers",
    prismLanguage: "protobuf",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".tf": {
    label: "Terraform",
    prismLanguage: "hcl",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".hcl": {
    label: "HCL",
    prismLanguage: "hcl",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".nix": {
    label: "Nix",
    prismLanguage: "nix",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".cmake": {
    label: "CMake",
    prismLanguage: "cmake",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".gradle": {
    label: "Gradle",
    prismLanguage: "groovy",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: SLASH_COMMENT,
  },
  ".groovy": {
    label: "Groovy",
    prismLanguage: "groovy",
    previewKind: "code",
    iconCategory: "code",
    commentSyntax: SLASH_COMMENT,
  },
  ".dockerfile": {
    label: "Dockerfile",
    prismLanguage: "docker",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".makefile": {
    label: "Makefile",
    prismLanguage: "makefile",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".md": {
    label: "Markdown",
    prismLanguage: "markdown",
    previewKind: "markdown",
    iconCategory: "doc",
    commentSyntax: HTML_COMMENT,
  },
  ".markdown": {
    label: "Markdown",
    prismLanguage: "markdown",
    previewKind: "markdown",
    iconCategory: "doc",
    commentSyntax: HTML_COMMENT,
  },
  ".mdx": {
    label: "MDX",
    prismLanguage: "markdown",
    previewKind: "markdown",
    iconCategory: "doc",
    commentSyntax: HTML_COMMENT,
  },
  ".csv": {
    label: "CSV",
    prismLanguage: "plaintext",
    previewKind: "csv",
    iconCategory: "data",
    commentSyntax: NO_COMMENT,
  },
  ".tsv": {
    label: "TSV",
    prismLanguage: "plaintext",
    previewKind: "csv",
    iconCategory: "data",
    commentSyntax: NO_COMMENT,
  },
  ".diff": {
    label: "Diff",
    prismLanguage: "diff",
    previewKind: "code",
    iconCategory: "text",
    commentSyntax: NO_COMMENT,
  },
  ".patch": {
    label: "Patch",
    prismLanguage: "diff",
    previewKind: "code",
    iconCategory: "text",
    commentSyntax: NO_COMMENT,
  },
  ".lock": {
    label: "Lockfile",
    prismLanguage: "plaintext",
    previewKind: "code",
    iconCategory: "lock",
    commentSyntax: HASH_COMMENT,
  },
  ".log": {
    label: "Log",
    prismLanguage: "plaintext",
    previewKind: "code",
    iconCategory: "text",
    commentSyntax: NO_COMMENT,
  },
  ".txt": {
    label: "Plain Text",
    prismLanguage: "plaintext",
    previewKind: "code",
    iconCategory: "text",
    commentSyntax: NO_COMMENT,
  },
  ".png": {
    label: "PNG Image",
    prismLanguage: "plaintext",
    previewKind: "image",
    iconCategory: "image",
    commentSyntax: NO_COMMENT,
  },
  ".jpg": {
    label: "JPEG Image",
    prismLanguage: "plaintext",
    previewKind: "image",
    iconCategory: "image",
    commentSyntax: NO_COMMENT,
  },
  ".jpeg": {
    label: "JPEG Image",
    prismLanguage: "plaintext",
    previewKind: "image",
    iconCategory: "image",
    commentSyntax: NO_COMMENT,
  },
  ".gif": {
    label: "GIF Image",
    prismLanguage: "plaintext",
    previewKind: "image",
    iconCategory: "image",
    commentSyntax: NO_COMMENT,
  },
  ".webp": {
    label: "WebP Image",
    prismLanguage: "plaintext",
    previewKind: "image",
    iconCategory: "image",
    commentSyntax: NO_COMMENT,
  },
  ".ico": {
    label: "Icon",
    prismLanguage: "plaintext",
    previewKind: "image",
    iconCategory: "image",
    commentSyntax: NO_COMMENT,
  },
  ".bmp": {
    label: "BMP Image",
    prismLanguage: "plaintext",
    previewKind: "image",
    iconCategory: "image",
    commentSyntax: NO_COMMENT,
  },
  ".avif": {
    label: "AVIF Image",
    prismLanguage: "plaintext",
    previewKind: "image",
    iconCategory: "image",
    commentSyntax: NO_COMMENT,
  },
  ".pdf": {
    label: "PDF Document",
    prismLanguage: "plaintext",
    previewKind: "binary",
    iconCategory: "binary",
    commentSyntax: NO_COMMENT,
  },
  ".zip": {
    label: "Archive",
    prismLanguage: "plaintext",
    previewKind: "binary",
    iconCategory: "binary",
    commentSyntax: NO_COMMENT,
  },
  ".tar": {
    label: "Archive",
    prismLanguage: "plaintext",
    previewKind: "binary",
    iconCategory: "binary",
    commentSyntax: NO_COMMENT,
  },
  ".gz": {
    label: "Archive",
    prismLanguage: "plaintext",
    previewKind: "binary",
    iconCategory: "binary",
    commentSyntax: NO_COMMENT,
  },
  ".db": {
    label: "Database",
    prismLanguage: "plaintext",
    previewKind: "binary",
    iconCategory: "database",
    commentSyntax: NO_COMMENT,
  },
  ".sqlite": {
    label: "SQLite",
    prismLanguage: "plaintext",
    previewKind: "binary",
    iconCategory: "database",
    commentSyntax: NO_COMMENT,
  },
  ".sqlite3": {
    label: "SQLite",
    prismLanguage: "plaintext",
    previewKind: "binary",
    iconCategory: "database",
    commentSyntax: NO_COMMENT,
  },
};

const FILENAME_DESCRIPTORS: Record<string, IdeFileDescriptor> = {
  dockerfile: {
    label: "Dockerfile",
    prismLanguage: "docker",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  makefile: {
    label: "Makefile",
    prismLanguage: "makefile",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  gnumakefile: {
    label: "Makefile",
    prismLanguage: "makefile",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  justfile: {
    label: "Justfile",
    prismLanguage: "makefile",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  cmakelists: {
    label: "CMake",
    prismLanguage: "cmake",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  "cmakelists.txt": {
    label: "CMake",
    prismLanguage: "cmake",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  jenkinsfile: {
    label: "Jenkinsfile",
    prismLanguage: "groovy",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: SLASH_COMMENT,
  },
  vagrantfile: {
    label: "Vagrantfile",
    prismLanguage: "ruby",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  procfile: {
    label: "Procfile",
    prismLanguage: "yaml",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".gitignore": {
    label: "Git Ignore",
    prismLanguage: "git",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".dockerignore": {
    label: "Docker Ignore",
    prismLanguage: "git",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".editorconfig": {
    label: "EditorConfig",
    prismLanguage: "ini",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".env": {
    label: "Environment",
    prismLanguage: "bash",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: HASH_COMMENT,
  },
  ".zshrc": {
    label: "Zsh Config",
    prismLanguage: "bash",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: HASH_COMMENT,
  },
  ".bashrc": {
    label: "Bash Config",
    prismLanguage: "bash",
    previewKind: "code",
    iconCategory: "shell",
    commentSyntax: HASH_COMMENT,
  },
  "bun.lock": {
    label: "Bun Lockfile",
    prismLanguage: "json",
    previewKind: "code",
    iconCategory: "lock",
    commentSyntax: NO_COMMENT,
  },
  "cargo.lock": {
    label: "Cargo Lockfile",
    prismLanguage: "toml",
    previewKind: "code",
    iconCategory: "lock",
    commentSyntax: HASH_COMMENT,
  },
  "package.json": {
    label: "Package Manifest",
    prismLanguage: "json",
    previewKind: "code",
    iconCategory: "data",
    commentSyntax: NO_COMMENT,
  },
  "tsconfig.json": {
    label: "TypeScript Config",
    prismLanguage: "json",
    previewKind: "code",
    iconCategory: "config",
    commentSyntax: SLASH_COMMENT,
  },
};

const DEFAULT_DESCRIPTOR: IdeFileDescriptor = {
  label: "Plain Text",
  prismLanguage: "plaintext",
  previewKind: "code",
  iconCategory: "text",
  commentSyntax: NO_COMMENT,
};

function extractBaseName(filePathOrName?: string | null): string {
  if (!filePathOrName) return "";
  const normalized = filePathOrName.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return (idx >= 0 ? normalized.slice(idx + 1) : normalized).toLowerCase();
}

export function describeIdeFile(
  extension?: string | null,
  filePathOrName?: string | null
): IdeFileDescriptor {
  const baseName = extractBaseName(filePathOrName);
  if (baseName) {
    const exactMatch = FILENAME_DESCRIPTORS[baseName];
    if (exactMatch) return exactMatch;
    if (baseName.startsWith("dockerfile.")) return FILENAME_DESCRIPTORS.dockerfile;
    if (baseName.startsWith(".env.")) return FILENAME_DESCRIPTORS[".env"];
  }
  const normalizedExt = (extension || "").trim().toLowerCase();
  if (normalizedExt && EXTENSION_DESCRIPTORS[normalizedExt]) {
    return EXTENSION_DESCRIPTORS[normalizedExt];
  }
  if (baseName.includes(".")) {
    const inferredExt = `.${baseName.split(".").pop() || ""}`;
    if (EXTENSION_DESCRIPTORS[inferredExt]) {
      return EXTENSION_DESCRIPTORS[inferredExt];
    }
  }
  return DEFAULT_DESCRIPTOR;
}

export function supportsRichTogglePreview(
  extension?: string | null,
  filePathOrName?: string | null
): boolean {
  const kind = describeIdeFile(extension, filePathOrName).previewKind;
  return kind === "markdown" || kind === "svg" || kind === "csv";
}

export function isIdePreviewImage(
  extension?: string | null,
  filePathOrName?: string | null
): boolean {
  return describeIdeFile(extension, filePathOrName).previewKind === "image";
}
