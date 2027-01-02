import { WEB_SEARCH_BACKEND_IDS } from "./handlers/web-search-backends";
import type { Tool } from "./types";

export const baseToolSchemas: Record<string, Omit<Tool, "handler">> = {
  read: {
    name: "read",
    description:
      "Read files or list a directory (pass path array for up to 8 text files; single path for images).",
    category: "file",
    input_schema: {
      type: "object",
      properties: {
        path: {
          anyOf: [
            { type: "string" },
            { type: "array", items: { type: "string" }, minItems: 1, maxItems: 8 },
          ],
        },
        limit: { type: "number" },
        offset: { type: "number", description: "1-indexed start line" },
      },
      required: ["path"],
    },
    permissions: ["fs:read"],
  },
  write: {
    name: "write",
    description:
      "Create/overwrite a file. Returns byte count, SHA256, and JSON syntax check; independently verify semantics.",
    category: "file",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
      required: ["path", "content"],
    },
    permissions: ["fs:write"],
  },
  edit: {
    name: "edit",
    description: "Replace exact oldText with newText in a file.",
    category: "file",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        oldText: { type: "string" },
        newText: { type: "string" },
      },
      required: ["path", "oldText", "newText"],
    },
    permissions: ["fs:write"],
  },
  file_search: {
    name: "file_search",
    description: "Find files matching a glob pattern.",
    category: "file",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        cwd: { type: "string" },
      },
      required: ["pattern"],
    },
    permissions: ["fs:read"],
  },
  grep: {
    name: "grep",
    description: "Search file contents with ripgrep (regex supported).",
    category: "file",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string" },
        type: { type: "string", description: "File type (e.g. ts, py)" },
        context: { type: "number", description: "Context lines (default 2)" },
        maxResults: { type: "number", description: "Default 50" },
        caseSensitive: { type: "boolean" },
        recursive: { type: "boolean" },
      },
      required: ["pattern"],
    },
    permissions: ["fs:read"],
  },
  workspace_index_search: {
    name: "workspace_index_search",
    description: "Fast hybrid lexical+semantic file discovery by name, path, or intent.",
    category: "file",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        path: { type: "string" },
        limit: { type: "number", description: "Default 250, max 5000" },
      },
      required: ["query"],
    },
    permissions: ["fs:read"],
  },
  apply_patch: {
    name: "apply_patch",
    description: "Apply a unified git diff patch across files.",
    category: "file",
    input_schema: {
      type: "object",
      properties: {
        patch: { type: "string" },
        dryRun: { type: "boolean" },
      },
      required: ["patch"],
    },
    permissions: ["fs:write"],
  },

  exec: {
    name: "exec",
    description:
      "Run a shell command (use workdir; background=true for servers instead of '&'; manage via process).",
    category: "process",
    input_schema: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout: { type: "number", description: "Seconds (default 30)" },
        background: { type: "boolean" },
        elevated: { type: "boolean" },
        workdir: { type: "string" },
        env: { type: "object" },
      },
      required: ["command"],
    },
    permissions: ["exec:run", "env:read", "env:write"],
  },
  process: {
    name: "process",
    description: "List, inspect, or kill background processes.",
    category: "process",
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "kill", "status"] },
        sessionId: { type: "string" },
      },
      required: ["action"],
    },
    permissions: ["exec:manage"],
  },

  ssh: {
    name: "ssh",
    description:
      "Run a command on a remote host over SSH using password authentication. Works headless on any platform (Windows, macOS, Linux) - no sshpass, plink, or paramiko needed. Prefer this over shelling out to `sshpass ssh` / `ssh`. Use scp to transfer files.",
    category: "process",
    input_schema: {
      type: "object",
      properties: {
        host: { type: "string", description: "Remote host address" },
        port: { type: "number", description: "SSH port (default 22)" },
        username: { type: "string", description: "Remote username" },
        password: { type: "string", description: "Remote password" },
        command: { type: "string", description: "Command to run on the remote host" },
        timeout_seconds: { type: "number", description: "Timeout in seconds (default 60)" },
        strict_host_key: {
          type: "boolean",
          description: "Verify the remote host key against known_hosts (default false)",
        },
      },
      required: ["host", "username", "password", "command"],
    },
    permissions: ["exec:run"],
  },
  scp: {
    name: "scp",
    description:
      "Transfer a file to or from a remote host over SSH/SFTP using password authentication. Works headless on any platform (Windows, macOS, Linux) - no sshpass/pscp needed.",
    category: "process",
    input_schema: {
      type: "object",
      properties: {
        host: { type: "string", description: "Remote host address" },
        port: { type: "number", description: "SSH port (default 22)" },
        username: { type: "string", description: "Remote username" },
        password: { type: "string", description: "Remote password" },
        direction: {
          type: "string",
          enum: ["upload", "download"],
          description: "upload: local to remote, download: remote to local",
        },
        local_path: { type: "string", description: "Path on this machine" },
        remote_path: { type: "string", description: "Path on the remote host" },
        timeout_seconds: { type: "number", description: "Timeout in seconds (default 120)" },
        strict_host_key: {
          type: "boolean",
          description: "Verify the remote host key against known_hosts (default false)",
        },
      },
      required: ["host", "username", "password", "direction", "local_path", "remote_path"],
    },
    permissions: ["exec:run"],
  },
  browser: {
    name: "browser",
    description:
      "Control browser sessions (embedded by default; pass target='chrome' to drive user's Chrome via extension). Flow: open -> snapshot (prefer refs='aria') -> act using targetId+ref. Use openVisual only when explicitly requested; keep open unless asked to close.",
    category: "browser",
    input_schema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "status",
            "start",
            "stop",
            "close",
            "profiles",
            "createProfile",
            "deleteProfile",
            "startProfile",
            "stopProfile",
            "profileTabs",
            "openProfileTab",
            "closeProfileTab",
            "tabs",
            "open",
            "openVisual",
            "focus",
            "navigate",
            "snapshot",
            "screenshot",
            "pdf",
            "console",
            "upload",
            "dialog",
            "click",
            "type",
            "press",
            "select",
            "hover",
            "scroll",
            "drag",
            "fill",
            "resize",
            "evaluate",
            "wait",
            "act",
          ],
          description: "Browser action",
        },
        sessionId: { type: "string" },
        target: {
          type: "string",
          enum: ["embedded", "chrome"],
          description: "embedded (default) or user chrome",
        },
        name: { type: "string", description: "Profile name" },
        profile: { type: "string", description: "Profile name" },
        color: { type: "string", description: "Profile hex color" },
        headless: { type: "boolean", description: "Default true; false only if requested" },
        visual: { type: "boolean", description: "Separate Chrome window (explicit request only)" },
        pageId: { type: "string" },
        url: { type: "string", description: "URL for start/open/navigate" },
        targetId: { type: "string", description: "Tab ID from snapshot" },
        selector: { type: "string", description: "CSS selector" },
        ref: { type: "string", description: "Element ref from snapshot" },
        text: { type: "string" },
        key: { type: "string", description: "Key name (e.g. Enter)" },
        values: { type: "array", items: { type: "string" } },
        fields: { type: "array", items: { type: "object" }, description: "[{ref,value}]" },
        script: { type: "string", description: "JS code" },
        request: {
          type: "object",
          description: "Act payload: {kind,ref,text?,key?}",
          properties: {
            kind: { type: "string" },
            ref: { type: "string" },
            text: { type: "string" },
            key: { type: "string" },
          },
        },
        kind: { type: "string", description: "Legacy act kind" },
        button: { type: "string", enum: ["left", "right", "middle"] },
        doubleClick: { type: "boolean" },
        modifiers: { type: "array", items: { type: "string" } },
        submit: { type: "boolean" },
        slowly: { type: "boolean" },
        clear: { type: "boolean" },
        fullPage: { type: "boolean" },
        type: { type: "string", enum: ["png", "jpeg"] },
        quality: { type: "number" },
        format: { type: "string", enum: ["aria", "ai"] },
        compact: { type: "boolean" },
        interactive: { type: "boolean" },
        depth: { type: "number" },
        maxChars: { type: "number" },
        waitUntil: { type: "string", enum: ["load", "domcontentloaded", "networkidle"] },
        loadState: { type: "string", enum: ["load", "domcontentloaded", "networkidle"] },
        timeout: { type: "number" },
        timeoutMs: { type: "number" },
        state: { type: "string", enum: ["visible", "hidden", "attached", "detached"] },
        timeMs: { type: "number" },
        startRef: { type: "string" },
        endRef: { type: "string" },
        width: { type: "number" },
        height: { type: "number" },
        viewportMode: {
          type: "string",
          enum: ["responsive", "mobile", "desktop"],
          description: "responsive|mobile|desktop preset",
        },
        paths: { type: "array", items: { type: "string" } },
        inputRef: { type: "string" },
        accept: { type: "boolean" },
        promptText: { type: "string" },
        fn: { type: "string" },
        landscape: { type: "boolean" },
        printBackground: { type: "boolean" },
      },
      required: ["action"],
    },
    permissions: ["browser:control"],
  },

  web_fetch: {
    name: "web_fetch",
    description: "Fetch and extract readable content from a URL (direct with fallback extractors).",
    category: "browser",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string" },
        extractMode: { type: "string", enum: ["markdown", "text"] },
        maxChars: { type: "number" },
        provider: { type: "string", enum: ["direct", "firecrawl", "parallel"] },
        objective: { type: "string" },
      },
      required: ["url"],
    },
    permissions: ["net:fetch"],
  },

  web_search: {
    name: "web_search",
    description:
      "Search the web (titles, URLs, snippets) via configured backends with DuckDuckGo fallback.",
    category: "browser",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        count: { type: "number", description: "1-10, default 5" },
        provider: {
          type: "string",
          enum: [...WEB_SEARCH_BACKEND_IDS],
        },
        categories: {
          type: "array",
          items: { type: "string", enum: ["github", "research", "pdf"] },
        },
        includeDomains: { type: "array", items: { type: "string" } },
        excludeDomains: { type: "array", items: { type: "string" } },
        timeRange: { type: "string", description: "qdr:d|w|m|y" },
        location: { type: "string" },
        country: { type: "string", description: "ISO country code" },
      },
      required: ["query"],
    },
    permissions: ["net:fetch"],
  },

  x_search: {
    name: "x_search",
    description:
      "Search X (Twitter) in real time via xAI Grok Live Search. Returns a summary of relevant posts plus citation URLs. Requires XAI_API_KEY. Use for current events, sentiment, or what people are posting now.",
    category: "browser",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to search X/Twitter for" },
        count: { type: "number", description: "Max posts to search (1-30, default 15)" },
        fromHandles: {
          type: "array",
          items: { type: "string" },
          description: "Optional: only include posts from these X handles (without @)",
        },
        excludeHandles: {
          type: "array",
          items: { type: "string" },
          description: "Optional: exclude posts from these X handles",
        },
        fromDate: { type: "string", description: "Optional ISO date (YYYY-MM-DD) lower bound" },
        toDate: { type: "string", description: "Optional ISO date (YYYY-MM-DD) upper bound" },
      },
      required: ["query"],
    },
    permissions: ["net:fetch"],
  },

  transcribe: {
    name: "transcribe",
    description:
      "Transcribe an audio file to text (speech-to-text) via the configured OpenAI/OpenAI Codex speech provider, with GROQ_API_KEY or OPENAI_API_KEY fallback.",
    category: "media",
    input_schema: {
      type: "object",
      properties: {
        audioPath: { type: "string", description: "Local path to an audio file (<=25MB)" },
        url: { type: "string", description: "URL of an audio file (alternative to audioPath)" },
        providerId: {
          type: "string",
          description: "Optional configured OpenAI/OpenAI Codex provider id",
        },
        language: { type: "string", description: "Optional ISO-639-1 language hint (e.g. en)" },
        prompt: { type: "string", description: "Optional context prompt to guide transcription" },
        model: { type: "string", description: "Optional model override" },
      },
      required: [],
    },
    permissions: ["net:fetch", "fs:read"],
  },

  memory_search: {
    name: "memory_search",
    description: "Search long-term memory.",
    category: "memory",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        maxResults: { type: "number" },
      },
      required: ["query"],
    },
    permissions: ["memory:read"],
  },
  session_search: {
    name: "session_search",
    description: "Full-text search across past chat sessions and messages.",
    category: "memory",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        maxResults: { type: "number", description: "Default 20, max 100" },
        offset: { type: "number" },
        sessionId: { type: "string" },
        role: { type: "string", description: "user|assistant|system|tool" },
      },
      required: ["query"],
    },
    permissions: ["memory:read"],
  },
  memory_get: {
    name: "memory_get",
    description: "Read specific lines of a memory file.",
    category: "memory",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        from: { type: "number" },
        lines: { type: "number" },
      },
      required: ["path"],
    },
    permissions: ["memory:read"],
  },
  memory_save: {
    name: "memory_save",
    description: "Save context to long-term memory.",
    category: "memory",
    input_schema: {
      type: "object",
      properties: {
        content: { type: "string" },
        type: { type: "string", enum: ["fact", "preference", "context", "narrative"] },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["content"],
    },
    permissions: ["memory:write"],
  },
  memory_save_durable: {
    name: "memory_save_durable",
    description:
      "Save important persistent information to MEMORY.md (preferences, decisions, conventions, goals, critical facts). Unlike daily logs, durable memories persist across sessions.",
    category: "memory",
    input_schema: {
      type: "object",
      properties: {
        content: { type: "string", description: "Content to save durably" },
        category: {
          type: "string",
          enum: ["preference", "decision", "convention", "goal", "fact"],
          description: "Type of durable memory",
        },
        source: { type: "string", description: "Source or context of this memory" },
      },
      required: ["content"],
    },
    permissions: ["memory:write"],
  },
  memory_context: {
    name: "memory_context",
    description:
      "Get recent memory context (MEMORY.md + last 1-2 days of daily logs) for prompt injection",
    category: "memory",
    input_schema: {
      type: "object",
      properties: {
        maxLines: { type: "number", description: "Maximum lines to return (default 50)" },
      },
    },
    permissions: ["memory:read"],
  },
  sessions_spawn: {
    name: "sessions_spawn",
    description:
      "Spawn an isolated sub-agent run and return runId. The child result is not inserted into the parent transcript automatically; call sessions_wait(runIds). Each sessions_spawn call creates a new run, so do not call it again to retrieve results.",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Complete task prompt for the sub-agent" },
        label: { type: "string" },
        agentId: { type: "string", description: "Target agent ID or name" },
        model: { type: "string" },
        thinking: { type: "string", description: "off|minimal|low|medium|high|max" },
        maxToolIterations: { type: "number", description: "Optional cap (1-10000)" },
        runTimeoutSeconds: { type: "number", description: "Timeout seconds (0=none)" },
        timeoutSeconds: { type: "number" },
        maxActiveChildren: { type: "number", description: "Default 3 (0=unlimited)" },
        cleanup: { type: "string", enum: ["keep", "delete"] },
      },
      required: ["task"],
    },
    permissions: ["sessions:create"],
  },

  sessions_transfer: {
    name: "sessions_transfer",
    description:
      "Hand off active chat ownership to another user-facing agent with shared context. Use sessions_spawn to keep control.",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Target agent ID/name" },
        reason: { type: "string" },
        contextMode: { type: "string", enum: ["full", "recent", "summary"] },
        contextSummary: { type: "string" },
      },
      required: ["agentId", "reason"],
    },
    permissions: ["sessions:send"],
  },

  sessions_wait: {
    name: "sessions_wait",
    description: "Wait for sub-agent runIds from sessions_spawn and return results.",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        runIds: { type: "array", items: { type: "string" }, description: "Up to 10 runIds" },
        timeoutSeconds: { type: "number", description: "Default 120, max 600, 0=poll" },
      },
      required: ["runIds"],
    },
    permissions: ["sessions:read"],
  },

  sessions_send: {
    name: "sessions_send",
    description: "Send a message to an existing session",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "Session ID" },
        message: { type: "string", description: "Message to send" },
      },
      required: ["sessionId", "message"],
    },
    permissions: ["sessions:send"],
  },
  sessions_history: {
    name: "sessions_history",
    description: "Get conversation history for a session",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "Session ID" },
        limit: { type: "number", description: "Maximum messages to return" },
      },
      required: ["sessionId"],
    },
    permissions: ["sessions:read"],
  },
  sessions_list: {
    name: "sessions_list",
    description: "List all active sessions",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        agentId: { type: "string", description: "Filter by agent ID" },
      },
    },
    permissions: ["sessions:list"],
  },
  session_status: {
    name: "session_status",
    description:
      "Get detailed status of a session including message count, token estimate, and uptime",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        sessionId: {
          type: "string",
          description: "Session ID to check. If omitted, returns main session status",
        },
      },
    },
    permissions: ["sessions:read"],
  },

  agents_list: {
    name: "agents_list",
    description: "List all available agents",
    category: "core",
    input_schema: {
      type: "object",
      properties: {},
    },
    permissions: ["agents:read"],
  },
  artifacts: {
    name: "artifacts",
    description:
      "Manage session markdown artifacts (list/read/create/update/append/delete/check) for plans, checklists, and walkthroughs.",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "read", "create", "update", "append", "delete", "check"],
        },
        sessionId: { type: "string" },
        kind: {
          type: "string",
          enum: ["task", "implementation", "walkthrough", "notes", "custom"],
        },
        name: { type: "string", description: "Artifact stem (e.g. task, plan)" },
        title: { type: "string" },
        content: { type: "string" },
        items: { type: "array", items: { type: "string" }, description: "Checklist items" },
        overwrite: { type: "boolean" },
        maxChars: { type: "number" },
        item: { type: "number", description: "1-based checklist index" },
        checked: { type: "boolean" },
      },
      required: ["action"],
    },
    permissions: ["fs:read", "fs:write"],
  },
  wallet: {
    name: "wallet",
    description:
      "Use the local encrypted multi-chain wallet (ETH, BTC, SOL). Read-only actions include status, addresses, accounts, native/token balances, transaction history, receive addresses, direct RPC reads, price quotes (Chainlink/Pyth/Jupiter), endpoint discovery, dapp capabilities, and dry-run swap quotes. Fund-moving or signing actions include sends, message signing, ERC-20/SPL transfers, ETH contract writes, Solana program instructions, swap execution (Uniswap v2/v3, Jupiter, Pump), dapp adapter writes, and x402 paid HTTP requests; those require explicit user intent, wallet agent access, policy approval, and an unlocked wallet.",
    category: "core",
    input_schema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "status",
            "address",
            "accounts",
            "balances",
            "token_balances",
            "token_transactions",
            "transactions",
            "receive",
            "send",
            "send_token",
            "sign_message",
            "eth_contract_call",
            "sol_program_instruction",
            "swap_eth_uniswap",
            "endpoints",
            "dapp_capabilities",
            "rpc_call",
            "dapp",
            "dapp_call",
            "x402_request",
            "price",
            "price_quote",
            "swap",
            "swap_quote",
            "swap_execute",
          ],
          description:
            "Wallet action. Prefer read-only actions for status, balances, portfolio, history, pricing, and quote requests; use fund-moving/signing actions only with explicit user intent, wallet agent access, and policy allowance.",
        },
        chain: {
          type: "string",
          enum: ["eth", "btc", "sol"],
          description: "Blockchain network",
        },
        chains: {
          type: "array",
          items: { type: "string", enum: ["eth", "btc", "sol"] },
          description: "List of chains to query for accounts/balances",
        },
        count: {
          type: "number",
          description: "Number of derived accounts per chain (default 1, max 20)",
        },
        startIndex: {
          type: "number",
          description: "Derivation index offset for accounts/balances",
        },
        index: {
          type: "number",
          description: "Single derivation index for receive/send/transactions/sign_message",
        },
        limit: {
          type: "number",
          description: "Transaction history limit (default 10, max 50)",
        },
        to: {
          type: "string",
          description: "Destination address for send action",
        },
        amount: {
          type: "string",
          description: "Transfer amount for send action, in native units",
        },
        memo: {
          type: "string",
          description: "Optional memo for SOL/ETH send transactions",
        },
        feeRate: {
          type: "number",
          description: "Optional BTC fee rate in sats/vByte",
        },
        tokenAddress: {
          type: "string",
          description:
            "ERC-20 contract address (ETH) or SPL/Token-2022 mint address or known symbol such as CYB (SOL) for send_token/token_transactions",
        },
        mint: {
          type: "string",
          description: "Alias for tokenAddress on Solana token actions",
        },
        decimals: {
          type: "number",
          description: "Optional token decimals override for send_token",
        },
        includeZero: {
          type: "boolean",
          description: "When true, token_balances includes zero-balance tokens",
        },
        message: {
          type: "string",
          description: "Message to sign when action is sign_message",
        },
        contractAddress: {
          type: "string",
          description: "ETH smart contract address for eth_contract_call",
        },
        abi: {
          type: "string",
          description:
            "Optional contract ABI as JSON string or function fragment (e.g. 'transfer(address,uint256)'). Omit when methodSignature is provided.",
        },
        method: {
          type: "string",
          description:
            "Contract method name for eth_contract_call (or full selector like 'swapExactETHForTokens(uint256,address[],address,uint256)'). Also used as JSON-RPC method for action=rpc_call.",
        },
        methodSignature: {
          type: "string",
          description:
            "Optional method selector for overloaded methods, e.g. 'approve(address,uint256)'. Can be used without abi for dynamic calls.",
        },
        args: {
          type: "array",
          items: {},
          description: "Method arguments for eth_contract_call",
        },
        value: {
          type: "string",
          description: "Optional ETH value in ETH units for payable contract calls",
        },
        gasLimit: {
          type: "string",
          description: "Optional gas limit override for eth_contract_call",
        },
        gasPriceGwei: {
          type: "string",
          description: "Optional legacy gasPrice in gwei for eth_contract_call writes",
        },
        maxFeePerGasGwei: {
          type: "string",
          description: "Optional EIP-1559 maxFeePerGas in gwei",
        },
        maxPriorityFeePerGasGwei: {
          type: "string",
          description: "Optional EIP-1559 maxPriorityFeePerGas in gwei",
        },
        nonce: {
          type: "number",
          description: "Optional transaction nonce override for eth_contract_call writes",
        },
        readOnly: {
          type: "boolean",
          description:
            "When true, execute eth_contract_call as a static read (no broadcast/signature)",
        },
        rpcUrl: {
          type: "string",
          description:
            "Optional RPC override for send_token, token_transactions, eth_contract_call, sol_program_instruction, and swap_eth_uniswap",
        },
        programId: {
          type: "string",
          description: "Solana program ID for sol_program_instruction",
        },
        keys: {
          type: "array",
          items: {
            type: "object",
            properties: {
              pubkey: { type: "string" },
              isSigner: { type: "boolean" },
              isWritable: { type: "boolean" },
            },
            required: ["pubkey"],
          },
          description: "Account metas for sol_program_instruction",
        },
        accounts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              pubkey: { type: "string" },
              address: { type: "string" },
              isSigner: { type: "boolean" },
              signer: { type: "boolean" },
              isWritable: { type: "boolean" },
              writable: { type: "boolean" },
            },
          },
          description: "Alias for keys in sol_program_instruction",
        },
        dataBase64: {
          type: "string",
          description: "Base64-encoded instruction data for sol_program_instruction",
        },
        dataHex: {
          type: "string",
          description:
            "Hex-encoded instruction data for sol_program_instruction (exclusive with dataBase64/dataUtf8)",
        },
        dataUtf8: {
          type: "string",
          description:
            "UTF-8 instruction data for sol_program_instruction (exclusive with dataBase64/dataHex)",
        },
        data: {
          type: "string",
          description: "Alias for dataUtf8 in sol_program_instruction",
        },
        computeUnitLimit: {
          type: "number",
          description: "Optional Solana compute unit limit override",
        },
        computeUnitPriceMicroLamports: {
          type: "number",
          description: "Optional Solana priority fee price in micro-lamports per CU",
        },
        skipPreflight: {
          type: "boolean",
          description: "Optional Solana skipPreflight flag for instructions and swap execution",
        },
        frontRunningProtection: {
          type: "boolean",
          description: "Request protected Pump transaction construction for dry-run quotes",
        },
        tipAmount: {
          type: "number",
          description: "Optional protected Pump route tip in SOL",
        },
        tokenOut: {
          type: "string",
          description:
            "Output token for swap_eth_uniswap/swap_quote/swap_execute; accepts ERC-20 address or symbol (e.g. LINK)",
        },
        amountEth: {
          type: "string",
          description:
            "Exact ETH amount to swap for swap_eth_uniswap/swap_quote/swap_execute (use either amountEth or percent)",
        },
        percent: {
          type: "number",
          description:
            "Percent of current balance to swap for swap_eth_uniswap/swap_quote/swap_execute (0-100, e.g. 50)",
        },
        minAmountOut: {
          type: "string",
          description: "Optional explicit minimum output amount; overrides slippageBps quote",
        },
        slippageBps: {
          type: "number",
          description: "Slippage tolerance in basis points for swap actions (default 100)",
        },
        deadlineSeconds: {
          type: "number",
          description: "Swap expiry window in seconds for ETH swap actions (default 900)",
        },
        recipient: {
          type: "string",
          description: "Optional recipient address for ETH swap output tokens",
        },
        dryRun: {
          type: "boolean",
          description:
            "When true, swap actions return quote/minOut without broadcasting a transaction. For action=swap, default is true unless execute=true.",
        },
        execute: {
          type: "boolean",
          description:
            "For action=swap only: when true, broadcasts the swap transaction (sets dryRun=false unless explicitly overridden)",
        },
        broadcast: {
          type: "boolean",
          description: "Alias for execute in action=swap",
        },
        source: {
          type: "string",
          enum: ["auto", "chainlink", "pyth", "jupiter"],
          description: "Price source for action=price or action=price_quote",
        },
        symbol: {
          type: "string",
          description: "Asset symbol (e.g., BTC, ETH, SOL) for action=price/action=price_quote",
        },
        pair: {
          type: "string",
          description: "Asset pair (e.g., BTC/USD) for action=price/action=price_quote",
        },
        feedAddress: {
          type: "string",
          description:
            "Chainlink feed contract address override for action=price/action=price_quote",
        },
        feedId: {
          type: "string",
          description: "Alias for pythFeedId in action=price/action=price_quote",
        },
        pythFeedId: {
          type: "string",
          description: "Explicit Pyth feed id for action=price/action=price_quote",
        },
        quoteCurrency: {
          type: "string",
          description: "Quote currency for action=price/action=price_quote (default USD)",
        },
        venue: {
          type: "string",
          enum: ["uniswap_v2", "uniswap_v3", "jupiter", "pump_swap"],
          description: "Swap venue for swap/swap_quote/swap_execute",
        },
        feeTier: {
          type: "number",
          description: "Uniswap v3 fee tier (100, 500, 3000, or 10000)",
        },
        inputMint: {
          type: "string",
          description: "Solana input mint or symbol for Jupiter and Pump swap actions",
        },
        outputMint: {
          type: "string",
          description: "Solana output mint or symbol for Jupiter and Pump swap actions",
        },
        amountRaw: {
          type: "string",
          description: "Exact swap input amount in raw base units (string integer)",
        },
        wrapUnwrapSol: {
          type: "boolean",
          description: "For Jupiter swaps, wrap/unwrap native SOL automatically (default true)",
        },
        adapter: {
          type: "string",
          enum: [
            "rpc_call",
            "eth_contract_call",
            "sol_program_instruction",
            "swap",
            "price",
            "x402_http",
          ],
          description:
            "Generic dapp adapter used by action=dapp/dapp_call (rpc_call, eth_contract_call, sol_program_instruction, swap, price, x402_http)",
        },
        payload: {
          type: "object",
          description: "JSON payload object for action=dapp/dapp_call",
        },
        input: {
          type: "object",
          description: "Alias for payload in action=dapp/dapp_call",
        },
        id: {
          type: "string",
          description: "Optional JSON-RPC id for action=rpc_call",
        },
        params: {
          type: "array",
          items: {},
          description: "JSON-RPC params array for action=rpc_call",
        },
        url: {
          type: "string",
          description: "Target URL for action=x402_request",
        },
        headers: {
          type: "object",
          description: "HTTP headers object for action=x402_request",
        },
        body: {
          description: "Request body for action=x402_request",
        },
        network: {
          type: "string",
          description: "Optional x402 network selector (e.g., eip155:8453)",
        },
        maxAmountAtomic: {
          type: "string",
          description: "Maximum x402 payment amount in atomic units for action=x402_request",
        },
        timeoutMs: {
          type: "number",
          description: "HTTP timeout override for action=x402_request",
        },
        parseJsonResponse: {
          type: "boolean",
          description: "Parse action=x402_request response as JSON when content-type is JSON",
        },
      },
      required: ["action"],
    },
    permissions: ["wallet:use"],
  },
};
