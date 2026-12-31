// Generated from web/openapi.json by scripts/openapi.py.

export interface Schemas {
  ApiError: {
    code: string;
    message: string;
  };
  Status: {
    mode: "local" | "server";
    registered: boolean;
  };
  User: {
    id: string;
    name: string;
    role: "admin" | "member";
    quota_bytes: number;
    tz: string;
    locale: string;
    disabled: boolean;
    nickname?: string;
    avatar_url?: string | null;
  };
  Login: {
    name: string;
    password: string;
    client_name?: string;
  };
  Registration: {
    name: string;
    password: string;
    invite?: string;
    client_name?: string;
  };
  SignedIn: {
    user: Schemas["User"];
    token: string;
  };
  Bootstrap: {
    token: string;
  };
  RegistrationSettings: {
    open: boolean;
  };
  NewUser: {
    name: string;
    password: string;
    role?: "admin" | "member";
    quota_bytes?: number;
    tz?: string;
    locale?: string;
    disabled?: boolean;
  };
  UserUpdate: {
    name?: string;
    password?: string;
    role?: "admin" | "member";
    quota_bytes?: number;
    tz?: string;
    locale?: string;
    disabled?: boolean;
  };
  ProfileUpdate: {
    tz?: string;
    locale?: string;
    nickname?: string;
  };
  SessionInfo: {
    id: string;
    expires_at: number;
    name: string;
    current: boolean;
  };
  InviteInput: {
    role?: "admin" | "member";
  };
  Invite: {
    id: string;
    role: "admin" | "member";
    expires_at: number;
  };
  IssuedInvite: {
    id: string;
    role: "admin" | "member";
    expires_at: number;
    token: string;
  };
  KeyInput: {
    name: string;
    scope: "read" | "opds" | "mcp";
  };
  ApiKey: {
    id: string;
    name: string;
    scope: "read" | "opds" | "mcp";
    created_at: number;
  };
  IssuedKey: {
    id: string;
    name: string;
    scope: "read" | "opds" | "mcp";
    created_at: number;
    token: string;
  };
  Device: {
    id: string;
    name: string;
    last_seen: number;
    last_sync_at: number | null;
  };
  DeviceName: {
    name: string;
  };
  Document: {
    id: string;
    hash: string;
    title: string;
    authors: string;
    lang: string;
    format: string;
    kind: "fixed" | "reflow";
    pages: number;
    size: number;
    added_at: number;
    deleted_at: number | null;
    percent: number;
    cover_url: string;
    folder_id: string | null;
    last_read_at: number | null;
    cloud_downloaded?: boolean;
    read_later?: boolean;
  };
  DocumentPatch: {
    title?: string;
    authors?: string;
    folder_id?: string | null;
  };
  Collection: {
    id: string;
    name: string;
    doc_count: number;
  };
  CollectionName: {
    name: string;
  };
  BookSelection: {
    doc_ids: Array<string>;
  };
  Rect: [number, number, number, number];
  Anchor: {
    quote?: string;
    prefix?: string;
    suffix?: string;
  };
  Annotation: {
    id: string;
    author_id: string;
    seq: number;
    doc_id: string;
    type: "highlight" | "note" | "bookmark";
    quote: string;
    note: string;
    color: string;
    locator_start: Schemas["Locator"];
    locator_end: Schemas["Locator"] | null;
    tags: Array<string>;
    device_id: string;
    updated_at: number;
    deleted_at: number | null;
    conflict_of: string | null;
    style: Schemas["AnnotationStyle"];
  };
  ProgressInput: {
    device_id: string;
    locator: Schemas["Locator"];
    percent: number;
  };
  Progress: {
    doc_id: string;
    device_id: string;
    locator: Schemas["Locator"];
    percent: number;
    updated_at: number;
  };
  Heartbeat: {
    doc_id: string;
    device_id: string;
    active: boolean;
    page?: number | null;
  };
  HeartbeatResult: {
    recorded: true;
    id: string;
    active_secs: number;
    last_at: number;
  } | {
    recorded: false;
  };
  DayStats: {
    day: string;
    seconds: number;
  };
  BookStats: {
    doc_id: string;
    title: string;
    seconds: number;
  };
  Goal: {
    minutes: number;
    enabled: boolean;
    day: string;
    today_seconds: number;
    achieved: boolean;
    streak_days: number;
  };
  GoalUpdate: {
    minutes?: number;
    enabled?: boolean;
  };
  SearchHit: {
    doc_id: string;
    title: string;
    quote: string;
    source: "metadata" | "part" | "annotation";
    locator: Schemas["Locator"];
  };
  TocEntry: {
    title: string;
    index: number;
    level: number;
  };
  TextBlock: {
    text: string;
    rect: Schemas["Rect"];
    confidence?: number;
  };
  PageLayout: {
    crop: Schemas["Rect"];
    columns: Array<Schemas["Rect"]>;
  };
  Upload: {
    file: Uint8Array;
  };
  Font: {
    id: string;
    face: number;
    family: string;
    style: string;
    weight: number;
    mime: string;
    size: number;
    coverage: string;
    owned: boolean;
    shared: boolean;
  };
  FontSharing: {
    shared: boolean;
  };
  Job: {
    id: string;
    doc_id: string;
    kind: string;
    state: "pending" | "running" | "paused" | "failed" | "done" | "cancelled";
    lang: string;
    page: number | null;
    progress: number;
    error: string | null;
    created: number;
  };
  JobState: {
    state: "pending" | "paused" | "cancelled";
  };
  Hlc: {
    millis: number;
    counter: number;
  };
  HlcInput: {
    millis: number;
    counter?: number;
  };
  Receipt: {
    op_id: string;
    id: string;
    seq: number;
    conflict_of?: string;
  };
  PullRequest: {
    since?: number;
    limit?: number;
    device_id?: string;
  };
  PushResult: {
    results: Array<Schemas["Receipt"]>;
  };
  ReadingSession: {
    id: string;
    doc_id: string;
    device_id: string;
    started_at: number;
    last_at: number;
    active_secs: number;
    active: boolean;
    page: number | null;
    days: {
      [key: string]: number;
    };
  };
  SessionSnapshot: {
    id?: string;
    doc_id?: string;
    device_id?: string;
    started_at: number;
    last_at: number;
    active_secs: number;
    active?: boolean;
    page?: number | null;
    days?: {
      [key: string]: number;
    };
  };
  TransferRequest: {
    device: string;
  };
  TransferCreated: {
    id: string;
    code: string;
    sender_key: string;
    expires: number;
    chunk_bytes: 2097152;
  };
  TransferStatus: {
    id: string;
    state: "pending" | "approved";
    device: string;
    peer: string;
    expires: number;
    files: number;
  };
  TransferApproval: {
    code: string;
  };
  Approved: {
    state: "approved";
  };
  Closed: {
    state: "closed";
  };
  TransferFile: {
    name: string;
    size: number;
  };
  TransferUpload: {
    id: string;
    received: number;
    chunk_bytes: 2097152;
  };
  TransferOffset: {
    received: number;
    size: number;
    doc_id: string | null;
  };
  Received: {
    received: number;
  };
  Transferred: {
    doc_id: string;
  };
  QrInput: {
    url: string;
  };
  BridgeRequest: {
    path: string;
  };
  Bridge: {
    url: string;
  };
  KoLink: {
    username: string;
    password: string;
    path: "/kosync";
  };
  KoAuth: {
    authorized: "OK";
  };
  Health: {
    status: "ok";
  };
  ReaderEvent: {
    event: string;
    data?: unknown;
  };
  OpenApiDocument: {
    openapi: string;
    info: {
      [key: string]: unknown;
    };
    paths: {
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  FixedLocator: {
    v: 1;
    doc_hash?: string | null;
    rect?: Schemas["Rect"] | null;
    anchor?: Schemas["Anchor"] | null;
    cfi?: string | null;
    kind: "fixed";
    page: number;
    rects?: Array<Schemas["Rect"]>;
    points?: [number, number, number, number];
  };
  ReflowLocator: {
    v: 1;
    doc_hash?: string | null;
    rect?: Schemas["Rect"] | null;
    anchor?: Schemas["Anchor"] | null;
    cfi?: string | null;
    kind: "reflow";
    section: number;
    para?: number;
    offset?: number;
    points?: [number, number, number, number];
  };
  Locator: Schemas["FixedLocator"] | Schemas["ReflowLocator"];
  NewAnnotation: {
    id?: string;
    type: "highlight" | "note" | "bookmark";
    locator_start: Schemas["Locator"];
    quote?: string;
    note?: string;
    color?: string;
    locator_end?: Schemas["Locator"] | null;
    tags?: Array<string>;
    device_id?: string;
    style?: Schemas["AnnotationStyle"];
  };
  AnnotationPatch: {
    id?: string;
    type?: "highlight" | "note" | "bookmark";
    locator_start?: Schemas["Locator"];
    quote?: string;
    note?: string;
    color?: string;
    locator_end?: Schemas["Locator"] | null;
    tags?: Array<string>;
    device_id?: string;
    base_seq?: number;
    seq?: number;
    style?: Schemas["AnnotationStyle"];
  };
  KoPositionInput: {
    document: string;
    progress: string;
    percentage: number;
    device: string;
    device_id: string;
  };
  KoPosition: {
    document: string;
    progress: string;
    percentage: number;
    device: string;
    device_id: string;
    timestamp: number;
  };
  KoLookup: Schemas["KoPosition"] | Record<string, never>;
  Mutation: {
    op_id: string;
    id: string;
    doc_id: string;
    base_seq?: number;
    hlc?: Schemas["HlcInput"] | null;
    entity: "annotation";
    op: "upsert";
    data: Schemas["AnnotationPatch"];
  } | {
    op_id: string;
    id: string;
    doc_id: string;
    base_seq?: number;
    hlc?: Schemas["HlcInput"] | null;
    entity: "document";
    op: "upsert";
    data?: Schemas["DocumentPatch"] | null;
  } | {
    op_id: string;
    id: string;
    doc_id: string;
    base_seq?: number;
    hlc?: Schemas["HlcInput"] | null;
    entity: "progress";
    op: "upsert";
    data: {
      device_id?: string;
      locator: Schemas["Locator"];
      percent: number;
    };
  } | {
    op_id: string;
    id: string;
    doc_id: string;
    base_seq?: number;
    hlc?: Schemas["HlcInput"] | null;
    entity: "session";
    op: "upsert";
    data: Schemas["SessionSnapshot"];
  } | {
    op_id: string;
    id: string;
    doc_id: string;
    base_seq?: number;
    hlc?: Schemas["HlcInput"] | null;
    entity: "document" | "annotation" | "progress" | "session";
    op: "delete";
    data?: unknown;
  };
  PushRequest: {
    device_id: string;
    changes: Array<Schemas["Mutation"]>;
  };
  Change: {
    seq: number;
    doc_id: string;
    id: string;
    hlc: Schemas["Hlc"];
    device_id: string;
    entity: "document";
    op: "upsert" | "delete";
    data: Schemas["Document"];
  } | {
    seq: number;
    doc_id: string;
    id: string;
    hlc: Schemas["Hlc"];
    device_id: string;
    entity: "annotation";
    op: "upsert" | "delete";
    data: Schemas["Annotation"];
  } | {
    seq: number;
    doc_id: string;
    id: string;
    hlc: Schemas["Hlc"];
    device_id: string;
    entity: "progress";
    op: "upsert";
    data: Schemas["Progress"];
  } | {
    seq: number;
    doc_id: string;
    id: string;
    hlc: Schemas["Hlc"];
    device_id: string;
    entity: "session";
    op: "upsert";
    data: Schemas["ReadingSession"];
  } | {
    seq: number;
    doc_id: string;
    id: string;
    hlc: Schemas["Hlc"];
    device_id: string;
    entity: "progress" | "session";
    op: "delete";
    data: null;
  };
  PullPage: {
    changes: Array<Schemas["Change"]>;
    cursor: number;
    has_more: boolean;
  };
  PendingTransfer: {
    id: string;
    device: string;
    peer: string;
    expires: number;
  };
  LanAddress: string;
  LanPairUrl: string;
  LanReceiver: {
    id: string;
    url: Schemas["LanPairUrl"];
    fingerprint: string;
    expires: number;
    files: number;
  };
  LanStatus: {
    addresses: Array<Schemas["LanAddress"]>;
    session: Schemas["LanReceiver"] | null;
    last: {
      id: string;
      files: number;
    } | null;
  };
  LanStart: {
    address?: Schemas["LanAddress"] | null;
  };
  LanReceipt: {
    received: true;
  };
  Folder: {
    id: string;
    name: string;
    parent_id: string | null;
  };
  NewFolder: {
    name: string;
    parent_id?: string | null;
  };
  FolderUpdate: {
    name?: string;
    parent_id?: string | null;
  };
  MoveBooksToFolder: {
    folder_id: string | null;
    doc_ids: Array<string>;
  };
  TrashSelection: {
    doc_ids: Array<string>;
  };
  PasswordChange: {
    current_password: string;
    new_password: string;
  };
  GroupBooks: {
    name: string;
    parent_id: string | null;
    anchor_id: string;
    doc_ids: Array<string>;
  };
  GroupedBooks: {
    folder: Schemas["Folder"];
    empty_folders: Array<Schemas["Folder"]>;
  };
  MovedBooks: {
    empty_folders: Array<Schemas["Folder"]>;
  };
  AnnotationStyle: "highlight" | "solid" | "dashed" | "wavy" | "double" | "strikeout" | "rectangle" | "line" | "arrow" | "sticky";
  AdminMetrics: {
    cache_hits: number;
    cache_misses: number;
    cache_bytes: number;
    cache_limit_bytes: number;
    ocr_jobs: number;
    sqlite_busy_total: number;
    library_bytes: number | null;
  };
  AccountUpload: {
    id: string;
    name: string;
    size: number;
    chunk_bytes: number;
    received: number;
    doc_id: string | null;
  };
  StorageField: {
    key: string;
    label: string;
    kind: string;
    required: boolean;
    secret: boolean;
  };
  StoragePlugin: {
    id: string;
    label: string;
    fields: Array<Schemas["StorageField"]>;
    enabled: boolean;
    device_login_configured?: boolean;
    proxy_editable?: boolean;
    server_proxy?: boolean;
    default_mirror?: string;
    custom_mirror_editable?: boolean;
    server_mirrors?: Array<string>;
  };
  RemoteSource: {
    id: string;
    name: string;
    provider: string;
    enabled: boolean;
    last_synced_at: number | null;
    undownloaded_count: number;
  };
  RemoteBook: {
    id: string;
    source_id: string;
    source_name: string;
    provider: string;
    path: string;
    title: string;
    format: string;
    size: number | null;
    doc_id: string | null;
    reference?: string;
  };
  RemoteDownloadRecord: {
    id: string;
    title: string;
    path: string;
    source_name: string;
    doc_id: string | null;
    folder_name: string | null;
    downloaded_at: number;
    redownload: boolean;
  };
  McpRequest: {
    jsonrpc: "2.0";
    id?: string | number;
    method: string;
    params?: {
      [key: string]: unknown;
    };
  };
  McpResponse: {
    jsonrpc: "2.0";
    id: string | number;
    result: {
      [key: string]: unknown;
    };
  } | {
    jsonrpc: "2.0";
    id: string | number | null;
    error: {
      code: number;
      message: string;
      data?: unknown;
    };
  };
  ReadingPlan: {
    name: string;
    minutes: number;
    day: string;
    today_seconds: number;
    tracking_enabled: boolean;
  };
  ReadingPlanPlugin: {
    enabled: boolean;
    revision: number;
    plan: Schemas["ReadingPlan"] | null;
  };
  ReadingPlanToggle: {
    revision: number;
    enabled: boolean;
  };
  ReadingPlanDraft: {
    revision: number;
    name: string;
    minutes: number;
  };
  AssistantTextSettings: {
    protocol: "open_ai_responses" | "open_ai_chat" | "claude" | "gemini";
    endpoint: string;
    model: string;
    has_key: boolean;
  };
  AssistantSpeechSettings: {
    protocol: "open_ai" | "cloudflare_edge" | "neutts";
    endpoint: string;
    model: string;
    has_key: boolean;
    voice: string;
  };
  ReadingAssistantSettings: {
    enabled: boolean;
    revision: number;
    text: Schemas["AssistantTextSettings"] | null;
    speech: Schemas["AssistantSpeechSettings"] | null;
    neutts: {
      supported: boolean;
      installed: boolean;
      manage: boolean;
      voices: Array<{
        id: string;
        name: string;
      }>;
    };
  };
  AssistantVoice: {
    id: string;
    name: string;
    locale: string;
  };
  AssistantExcerpt: {
    part: number;
    quote: string;
  };
  KindleDeliveryConfig: {
    recipient: string;
    sender: string;
    host: string;
    port: 465 | 587;
    username: string;
    has_password: boolean;
  };
  KindleDeliveryState: {
    available: boolean;
    enabled: boolean;
    revision: number;
    config: Schemas["KindleDeliveryConfig"] | null;
  };
  BooxDeliveryConfig: {
    network: string;
    address: string | null;
    to_library: boolean;
  };
  BooxDeliveryState: {
    available: boolean;
    enabled: boolean;
    revision: number;
    config: Schemas["BooxDeliveryConfig"] | null;
  };
  DeviceDelivery: {
    kindle: Schemas["KindleDeliveryState"];
    boox: Schemas["BooxDeliveryState"];
  };
  DeviceDeliveryRevision: {
    revision: number;
  };
  ToggleDeviceDelivery: {
    revision: number;
    enabled: boolean;
  };
  KindleDeliveryDraft: {
    recipient: string;
    sender: string;
    host: string;
    port: 465 | 587;
    username?: string;
    revision: number;
    password?: string;
  };
  BooxDeliveryDraft: {
    network: string;
    address: string | null;
    to_library: boolean;
    revision: number;
  };
  BooxDevice: {
    address: string;
    model: string;
  };
  ZLibraryAuth: {
    method: "login";
    email: string;
    passphrase: string;
  } | {
    method: "session";
    user_id: string;
    user_key: string;
  };
  ZLibraryProxy: {
    mode: "default";
  } | {
    mode: "direct";
  } | {
    mode: "custom";
    url: string;
  };
  ZLibraryConnectionInput: {
    name: string;
    mirror?: string;
    auth?: Schemas["ZLibraryAuth"];
    proxy?: Schemas["ZLibraryProxy"];
  };
  ZLibrarySettings: {
    mirror: string;
    proxy_mode: "default" | "direct" | "custom";
  };
  ZLibraryBook: {
    reference: string;
    title: string;
    author: string;
    language: string;
    year: number | null;
    format: "epub" | "pdf";
    size: number | null;
  };
  ZLibrarySearch: {
    query: string;
    page?: number;
    language?: string | null;
    format?: "epub" | "pdf" | null;
  };
  ZLibrarySearchPage: {
    books: Array<Schemas["ZLibraryBook"]>;
    page: number;
    has_more: boolean;
  };
  ReadingListUpdate: {
    doc_ids: Array<string>;
    read_later: boolean;
  };
}

export interface Operations {
  getStatus: {
    responses: {
      "200": Schemas["Status"];
      "500": Schemas["ApiError"] | string;
    };
  };
  register: {
    body: Schemas["Registration"];
    responses: {
      "200": Schemas["SignedIn"];
      "400": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  login: {
    body: Schemas["Login"];
    responses: {
      "200": Schemas["SignedIn"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  exchangeLocalToken: {
    body?: Schemas["Bootstrap"];
    responses: {
      "200": Schemas["SignedIn"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  logout: {
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getMe: {
    responses: {
      "200": Schemas["User"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  updateMe: {
    body: Schemas["ProfileUpdate"];
    responses: {
      "200": Schemas["User"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listSessions: {
    responses: {
      "200": Array<Schemas["SessionInfo"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  revokeSession: {
    path: {
      id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listUsers: {
    responses: {
      "200": Array<Schemas["User"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  createUser: {
    body: Schemas["NewUser"];
    responses: {
      "200": Schemas["User"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getUser: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["User"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  updateUser: {
    path: {
      id: string;
    };
    body: Schemas["UserUpdate"];
    responses: {
      "200": Schemas["User"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  disableUser: {
    path: {
      id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getRegistrationSettings: {
    responses: {
      "200": Schemas["RegistrationSettings"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  updateRegistrationSettings: {
    body: Schemas["RegistrationSettings"];
    responses: {
      "200": Schemas["RegistrationSettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listInvites: {
    responses: {
      "200": Array<Schemas["Invite"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  createInvite: {
    body: Schemas["InviteInput"];
    responses: {
      "200": Schemas["IssuedInvite"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  revokeInvite: {
    path: {
      id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listKeys: {
    responses: {
      "200": Array<Schemas["ApiKey"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  createKey: {
    body: Schemas["KeyInput"];
    responses: {
      "200": Schemas["IssuedKey"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  revokeKey: {
    path: {
      id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listDevices: {
    responses: {
      "200": Array<Schemas["Device"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  nameDevice: {
    path: {
      id: string;
    };
    body: Schemas["DeviceName"];
    responses: {
      "200": Schemas["Device"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listDocuments: {
    query?: {
      folder_id?: string;
    };
    responses: {
      "200": Array<Schemas["Document"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  importDocument: {
    query?: {
      name?: string;
    };
    body: Uint8Array | Schemas["Upload"];
    responses: {
      "200": Schemas["Document"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  trashDocuments: {
    body: Schemas["TrashSelection"];
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getDocument: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["Document"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  updateDocument: {
    path: {
      id: string;
    };
    body: Schemas["DocumentPatch"];
    responses: {
      "200": Schemas["Document"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  trashDocument: {
    path: {
      id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listTrash: {
    responses: {
      "200": Array<Schemas["Document"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  purgeTrash: {
    body: {
      doc_ids: Array<string>;
    };
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  restoreDocument: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["Document"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listCollections: {
    responses: {
      "200": Array<Schemas["Collection"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  createCollection: {
    body: Schemas["CollectionName"];
    responses: {
      "200": Schemas["Collection"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getCollection: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["Collection"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  renameCollection: {
    path: {
      id: string;
    };
    body: Schemas["CollectionName"];
    responses: {
      "200": Schemas["Collection"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  deleteCollection: {
    path: {
      id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listCollectionDocuments: {
    path: {
      id: string;
    };
    responses: {
      "200": Array<Schemas["Document"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  addCollectionDocuments: {
    path: {
      id: string;
    };
    body: Schemas["BookSelection"];
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  removeCollectionDocuments: {
    path: {
      id: string;
    };
    body: Schemas["BookSelection"];
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  addCollectionDocument: {
    path: {
      id: string;
      doc_id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  removeCollectionDocument: {
    path: {
      id: string;
      doc_id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  searchLibrary: {
    query: {
      q: string;
      doc?: string;
      offset?: number;
    };
    responses: {
      "200": Array<Schemas["SearchHit"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listAnnotations: {
    query?: {
      q?: string;
      tag?: string;
      color?: string;
      type?: "note" | "bookmark" | "highlight";
      doc?: string;
    };
    responses: {
      "200": Array<Schemas["Annotation"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listDocumentAnnotations: {
    path: {
      id: string;
    };
    query?: {
      q?: string;
      tag?: string;
      color?: string;
      type?: "note" | "bookmark" | "highlight";
    };
    responses: {
      "200": Array<Schemas["Annotation"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  createAnnotation: {
    path: {
      id: string;
    };
    body: Schemas["NewAnnotation"];
    responses: {
      "200": Schemas["Annotation"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getAnnotation: {
    path: {
      id: string;
      aid: string;
    };
    responses: {
      "200": Schemas["Annotation"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  editAnnotation: {
    path: {
      id: string;
      aid: string;
    };
    body: Schemas["AnnotationPatch"];
    responses: {
      "200": Schemas["Annotation"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  deleteAnnotation: {
    path: {
      id: string;
      aid: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  exportNotes: {
    query?: {
      format?: "md" | "json";
      doc?: string;
    };
    responses: {
      "200": string | Array<Schemas["Annotation"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  exportDocumentNotes: {
    path: {
      id: string;
    };
    responses: {
      "200": string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getProgress: {
    path: {
      id: string;
    };
    query?: {
      device_id?: string;
    };
    responses: {
      "200": Schemas["Progress"] | null;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  saveProgress: {
    path: {
      id: string;
    };
    body: Schemas["ProgressInput"];
    responses: {
      "200": Schemas["Progress"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  heartbeat: {
    body: Schemas["Heartbeat"];
    responses: {
      "200": Schemas["HeartbeatResult"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getDailyStats: {
    responses: {
      "200": Array<Schemas["DayStats"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getBookStats: {
    responses: {
      "200": Array<Schemas["BookStats"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getDailyGoal: {
    responses: {
      "200": Schemas["Goal"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  setDailyGoal: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: Schemas["GoalUpdate"];
    responses: {
      "200": Schemas["Goal"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  clearReadingStats: {
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  pullChanges: {
    body: Schemas["PullRequest"];
    responses: {
      "200": Schemas["PullPage"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  pushChanges: {
    body: Schemas["PushRequest"];
    responses: {
      "200": Schemas["PushResult"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  downloadDocument: {
    path: {
      id: string;
    };
    header?: {
      Range?: string;
      "If-Modified-Since"?: string;
      "If-Unmodified-Since"?: string;
    };
    responses: {
      "200": Uint8Array | string;
      "206": Uint8Array | string;
      "304": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "412": void;
      "416": Uint8Array;
      "500": Schemas["ApiError"] | string;
    };
  };
  getCover: {
    path: {
      id: string;
    };
    header?: {
      Range?: string;
      "If-Modified-Since"?: string;
      "If-Unmodified-Since"?: string;
    };
    responses: {
      "200": Uint8Array | string;
      "206": Uint8Array;
      "304": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "412": void;
      "416": Uint8Array;
      "500": Schemas["ApiError"] | string;
    };
  };
  getToc: {
    path: {
      id: string;
    };
    responses: {
      "200": Array<Schemas["TocEntry"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getSectionBatch: {
    path: {
      id: string;
    };
    query: {
      start: number;
    };
    responses: {
      "200": {
        hash: string;
        sections: Array<string>;
      };
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getSection: {
    path: {
      id: string;
      index: number;
    };
    responses: {
      "200": string;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getResource: {
    path: {
      id: string;
      name: string;
    };
    header?: {
      Range?: string;
      "If-Modified-Since"?: string;
      "If-Unmodified-Since"?: string;
    };
    responses: {
      "200": Uint8Array;
      "206": Uint8Array;
      "304": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "412": void;
      "416": Uint8Array;
      "500": Schemas["ApiError"] | string;
    };
  };
  getPageText: {
    path: {
      id: string;
      index: number;
    };
    responses: {
      "200": Array<Schemas["TextBlock"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getPageLayout: {
    path: {
      id: string;
      index: number;
    };
    responses: {
      "200": Schemas["PageLayout"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  previewPageLayout: {
    path: {
      id: string;
      index: number;
    };
    body: Uint8Array;
    responses: {
      "200": Schemas["PageLayout"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  renderPage: {
    path: {
      id: string;
      index: number;
    };
    query?: {
      scale?: number;
      fmt?: "png" | "jpg" | "jpeg" | "webp";
      theme?: "day" | "night" | "paper";
      crop?: string;
    };
    header?: {
      "If-None-Match"?: string;
    };
    responses: {
      "200": Uint8Array;
      "304": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listJobs: {
    responses: {
      "200": Array<Schemas["Job"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  controlJob: {
    path: {
      id: string;
      action: "pause" | "resume" | "retry" | "cancel";
    };
    responses: {
      "200": Schemas["JobState"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  requestOcr: {
    path: {
      id: string;
    };
    query?: {
      page?: number;
      lang?: string;
    };
    responses: {
      "200": Schemas["JobState"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listOcrLanguages: {
    responses: {
      "200": Array<string>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  exportSearchablePdf: {
    path: {
      id: string;
    };
    query?: {
      lang?: string;
    };
    responses: {
      "200": Uint8Array;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  exportAnnotatedPdf: {
    path: {
      id: string;
    };
    responses: {
      "200": Uint8Array;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listFonts: {
    responses: {
      "200": Array<Schemas["Font"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  uploadFont: {
    query?: {
      name?: string;
    };
    body: Uint8Array | Schemas["Upload"];
    responses: {
      "200": Array<Schemas["Font"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  downloadFont: {
    path: {
      id: string;
    };
    header?: {
      Range?: string;
      "If-Modified-Since"?: string;
      "If-Unmodified-Since"?: string;
    };
    responses: {
      "200": Uint8Array;
      "206": Uint8Array;
      "304": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "412": void;
      "416": Uint8Array;
      "500": Schemas["ApiError"] | string;
    };
  };
  setFontSharing: {
    path: {
      id: string;
    };
    body: Schemas["FontSharing"];
    responses: {
      "200": Schemas["Font"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  deleteFont: {
    path: {
      id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  startTransfer: {
    body: Schemas["TransferRequest"];
    responses: {
      "200": Schemas["TransferCreated"];
      "400": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  lookupTransferCode: {
    body: Schemas["TransferApproval"];
    responses: {
      "200": Schemas["PendingTransfer"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getLanStatus: {
    responses: {
      "200": Schemas["LanStatus"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  startLanReceiver: {
    body: Schemas["LanStart"];
    responses: {
      "200": Schemas["LanReceiver"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  closeLanReceiver: {
    path: {
      id: string;
    };
    responses: {
      "204": void;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  sendLanBook: {
    query: {
      name: string;
      finish?: boolean;
    };
    header: {
      "X-Lampbean-Pair": Schemas["LanPairUrl"];
    };
    body: Uint8Array;
    responses: {
      "200": Schemas["LanReceipt"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  uploadToLanReceiver: {
    query: {
      name: string;
      finish?: boolean;
    };
    body: Uint8Array;
    responses: {
      "201": Schemas["LanReceipt"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "429": Schemas["ApiError"];
      "500": Schemas["ApiError"] | string;
    };
  };
  getTransfer: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["TransferStatus"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  closeTransfer: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["Closed"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  approveTransfer: {
    path: {
      id: string;
    };
    body: Schemas["TransferApproval"];
    responses: {
      "200": Schemas["Approved"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  createTransferUpload: {
    path: {
      id: string;
    };
    body: Schemas["TransferFile"];
    responses: {
      "200": Schemas["TransferUpload"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getUploadOffset: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["TransferOffset"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  putUploadChunk: {
    path: {
      id: string;
      n: number;
    };
    body: Uint8Array;
    responses: {
      "200": Schemas["Received"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  finishTransferUpload: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["Transferred"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  renderTransferQr: {
    body: Schemas["QrInput"];
    responses: {
      "200": string;
      "400": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  linkKoReader: {
    responses: {
      "200": Schemas["KoLink"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  authenticateKoReader: {
    responses: {
      "200": Schemas["KoAuth"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  saveKoProgress: {
    body: Schemas["KoPositionInput"];
    responses: {
      "200": Schemas["KoPosition"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getKoProgress: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["KoLookup"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getOpds: {
    responses: {
      "200": string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getOpdsWithSlash: {
    responses: {
      "200": string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  subscribeEvents: {
    header: {
      Upgrade: "websocket";
      Connection: string;
      "Sec-WebSocket-Key": string;
      "Sec-WebSocket-Version": "13";
    };
    message: Schemas["ReaderEvent"];
    responses: {
      "101": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "426": string;
      "500": Schemas["ApiError"] | string;
    };
  };
  createBridge: {
    body: Schemas["BridgeRequest"];
    responses: {
      "200": Schemas["Bridge"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  redeemBridge: {
    path: {
      code: string;
    };
    responses: {
      "303": void;
      "401": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  openShell: {
    query?: {
      token?: string;
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "303": void;
      "401": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "503": string;
    };
  };
  openReader: {
    query: {
      id: string;
      page?: number;
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "500": Schemas["ApiError"] | string;
    };
  };
  openImport: {
    query?: {
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "500": Schemas["ApiError"] | string;
    };
  };
  openTransferPage: {
    query?: {
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getAsset: {
    path: {
      path: string;
    };
    responses: {
      "200": Uint8Array;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getLogo: {
    responses: {
      "200": Uint8Array;
      "500": Schemas["ApiError"] | string;
    };
  };
  getServiceWorker: {
    responses: {
      "200": string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listOfflineShellAssets: {
    responses: {
      "200": Array<string>;
      "500": Schemas["ApiError"] | string;
    };
  };
  getShellAsset: {
    path: {
      shell_path: string;
    };
    responses: {
      "200": Uint8Array;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "503": string;
    };
  };
  getHealth: {
    responses: {
      "200": Schemas["Health"];
      "500": Schemas["ApiError"] | string;
    };
  };
  getAdminMetrics: {
    responses: {
      "200": Schemas["AdminMetrics"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getMetrics: {
    responses: {
      "200": string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getOpenApi: {
    responses: {
      "200": Schemas["OpenApiDocument"];
      "500": Schemas["ApiError"] | string;
    };
  };
  listFolders: {
    responses: {
      "200": Array<Schemas["Folder"]>;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  createFolder: {
    body: Schemas["NewFolder"];
    responses: {
      "200": Schemas["Folder"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getFolder: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["Folder"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  updateFolder: {
    path: {
      id: string;
    };
    body: Schemas["FolderUpdate"];
    responses: {
      "200": Schemas["Folder"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  deleteFolder: {
    path: {
      id: string;
    };
    query?: {
      if_empty?: boolean;
    };
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  moveBooksToFolder: {
    query?: {
      report_empty?: boolean;
    };
    body: Schemas["MoveBooksToFolder"];
    responses: {
      "200": Schemas["MovedBooks"];
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  openSetup: {
    query?: {
      lang?: "en" | "zh-CN";
      next?: string;
    };
    responses: {
      "200": string;
      "503": string;
    };
  };
  openLogin: {
    query?: {
      lang?: "en" | "zh-CN";
      next?: string;
    };
    responses: {
      "200": string;
      "503": string;
    };
  };
  openRegistration: {
    query?: {
      lang?: "en" | "zh-CN";
      next?: string;
      invite?: string;
    };
    responses: {
      "200": string;
      "503": string;
    };
  };
  openNotes: {
    query?: {
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "503": string;
    };
  };
  openStats: {
    query?: {
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "503": string;
    };
  };
  openSettings: {
    query?: {
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "503": string;
    };
  };
  openAdmin: {
    query?: {
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "503": string;
    };
  };
  openLibraryIndex: {
    query?: {
      lang?: "en" | "zh-CN";
    };
    responses: {
      "200": string;
      "503": string;
    };
  };
  changePassword: {
    body: Schemas["PasswordChange"];
    responses: {
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "400": Schemas["ApiError"] | string;
      "204": void;
    };
  };
  getAvatar: {
    query?: {
      v?: string;
    };
    responses: {
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "200": Uint8Array;
      "404": Schemas["ApiError"] | string;
    };
  };
  putAvatar: {
    body: Uint8Array;
    responses: {
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "400": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "200": Schemas["User"];
    };
  };
  removeAvatar: {
    responses: {
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "200": Schemas["User"];
    };
  };
  groupBooksInFolder: {
    body: Schemas["GroupBooks"];
    responses: {
      "200": Schemas["GroupedBooks"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  getAccountUploadLimits: {
    responses: {
      "200": {
        extensions?: Array<string>;
        converters?: {
          djvu: boolean;
          kindle: boolean;
        };
        max_book_bytes: number;
        chunk_bytes: number;
      };
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
    };
  };
  beginAccountUpload: {
    body: {
      name: string;
      size: number;
      sha256: string;
      owner?: string;
    };
    responses: {
      "200": Schemas["AccountUpload"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
    };
  };
  getAccountUpload: {
    path: {
      id: string;
    };
    responses: {
      "200": Schemas["AccountUpload"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
    };
  };
  cancelAccountUpload: {
    path: {
      id: string;
    };
    responses: {
      "200": {
        cancelled: boolean;
      };
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
    };
  };
  putAccountUploadChunk: {
    path: {
      id: string;
      n: number;
    };
    body: Uint8Array;
    responses: {
      "200": {
        received: number;
      };
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
    };
  };
  finishAccountUpload: {
    path: {
      id: string;
    };
    responses: {
      "200": {
        doc_id: string;
      };
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
    };
  };
  listStoragePlugins: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": Array<Schemas["StoragePlugin"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  setStoragePlugin: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      enabled: boolean;
    };
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  listRemoteSources: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": Array<Schemas["RemoteSource"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  createRemoteSource: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      name: string;
      provider: string;
      options?: {
        [key: string]: string;
      };
      authorization_id?: string;
    };
    responses: {
      "200": Schemas["RemoteSource"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  disconnectRemoteSource: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  scanRemoteSource: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": Schemas["RemoteSource"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  listRemoteBooks: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": Array<Schemas["RemoteBook"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  downloadRemoteBook: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      folder_id: string | null;
      redownload?: boolean;
      request_id?: string;
    };
    responses: {
      "200": Schemas["Document"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  listRemoteDownloads: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": Array<Schemas["RemoteDownloadRecord"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  clearRemoteDownloads: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  startOneDriveAuthorization: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      client_id?: string;
    };
    responses: {
      "200": {
        id: string;
        user_code: string;
        verification_uri: string;
        expires_in: number;
        interval: number;
      };
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  pollOneDriveAuthorization: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": {
        status: "pending" | "authorized";
        interval: number;
      };
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  connectZLibrary: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: Schemas["ZLibraryConnectionInput"];
    responses: {
      "200": Schemas["RemoteSource"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  getZLibrarySettings: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": Schemas["ZLibrarySettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  updateZLibrary: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: Schemas["ZLibraryConnectionInput"];
    responses: {
      "200": Schemas["RemoteSource"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  searchZLibrary: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: Schemas["ZLibrarySearch"];
    responses: {
      "200": Schemas["ZLibrarySearchPage"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  selectZLibraryBook: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      reference: string;
    };
    responses: {
      "200": Schemas["RemoteBook"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
    };
  };
  mcpRequest: {
    header: {
      Accept: string;
      "MCP-Protocol-Version"?: "2025-03-26" | "2025-06-18" | "2025-11-25";
    };
    body: Schemas["McpRequest"];
    responses: {
      "200": Schemas["McpResponse"];
      "202": void;
      "400": void;
      "401": void;
      "403": void;
      "406": void;
      "413": void;
      "415": void;
    };
  };
  getReadingPlanPlugin: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": Schemas["ReadingPlanPlugin"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  toggleReadingPlanPlugin: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: Schemas["ReadingPlanToggle"];
    responses: {
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "204": void;
      "409": Schemas["ApiError"] | string;
    };
  };
  saveReadingPlan: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: Schemas["ReadingPlanDraft"];
    responses: {
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "204": void;
      "409": Schemas["ApiError"] | string;
    };
  };
  getReadingAssistant: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    responses: {
      "200": Schemas["ReadingAssistantSettings"];
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  toggleReadingAssistant: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      revision: number;
      enabled: boolean;
    };
    responses: {
      "200": Schemas["ReadingAssistantSettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  testAssistantText: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      protocol: "open_ai_responses" | "open_ai_chat" | "claude" | "gemini";
      revision: number;
      endpoint?: string;
      key?: string;
      model: string;
    };
    responses: {
      "200": Schemas["ReadingAssistantSettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  removeAssistantText: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      revision: number;
    };
    responses: {
      "200": Schemas["ReadingAssistantSettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  testAssistantSpeech: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      protocol: "open_ai" | "cloudflare_edge" | "neutts";
      voice: string;
      locale?: "en" | "zh-CN";
      revision: number;
      endpoint?: string;
      key?: string;
      model?: string;
    };
    responses: {
      "200": (Schemas["ReadingAssistantSettings"]) & ({
        preview: string;
      });
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  removeAssistantSpeech: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      revision: number;
    };
    responses: {
      "200": Schemas["ReadingAssistantSettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  listAssistantEdgeVoices: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      revision: number;
      endpoint: string;
      key?: string;
    };
    responses: {
      "200": Array<Schemas["AssistantVoice"]>;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  askReadingAssistant: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      revision: number;
      question: string;
      locale?: "en" | "zh-CN";
      scope: "chapter";
      start: number;
      end: number;
    } | {
      revision: number;
      question: string;
      locale?: "en" | "zh-CN";
      scope: "book";
    } | {
      revision: number;
      question: string;
      locale?: "en" | "zh-CN";
      scope: "keywords";
    } | {
      revision: number;
      question: string;
      locale?: "en" | "zh-CN";
      scope: "passage";
      part: number;
      quote: string;
    };
    responses: {
      "200": {
        answer: string;
        sources: Array<Schemas["AssistantExcerpt"]>;
      } | {
        keywords: Array<string>;
        sources: Array<Schemas["AssistantExcerpt"]>;
      };
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  narrateBookPart: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      revision: number;
      part: number;
      offset?: number;
    };
    responses: {
      "200": Uint8Array;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  convertReaderDictionary: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      files: Array<Uint8Array>;
    };
    responses: {
      "200": string;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "408": void;
      "413": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
      "503": Schemas["ApiError"] | string;
    };
  };
  listPluginDescriptors: {
    responses: {
      "200": Array<{
        id: string;
        capability: string;
        scope: string;
        available: boolean;
      }>;
    };
  };
  getDeviceDelivery: {
    responses: {
      "200": Schemas["DeviceDelivery"];
    };
  };
  toggleDeviceDelivery: {
    path: {
      kind: "kindle" | "boox";
    };
    body: Schemas["ToggleDeviceDelivery"];
    responses: {
      "200": Schemas["DeviceDelivery"];
    };
  };
  saveKindleDelivery: {
    body: Schemas["KindleDeliveryDraft"];
    responses: {
      "200": Schemas["DeviceDelivery"];
    };
  };
  saveBooxDelivery: {
    body: Schemas["BooxDeliveryDraft"];
    responses: {
      "200": Schemas["DeviceDelivery"];
    };
  };
  discoverBooxDevices: {
    body: Schemas["DeviceDeliveryRevision"];
    responses: {
      "200": Array<Schemas["BooxDevice"]>;
    };
  };
  deliverBook: {
    path: {
      id: string;
      kind: "kindle" | "boox";
    };
    body: Schemas["DeviceDeliveryRevision"];
    responses: {
      "204": void;
    };
  };
  installNeuTTS: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      installed: boolean;
      accept_license: boolean;
    };
    responses: {
      "200": Schemas["ReadingAssistantSettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  extractNeuTTSVoice: {
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      revision: number;
      authorized: true;
      language: "zh" | "en";
      name: string;
      transcript: string;
      pcm: string;
    };
    responses: {
      "200": Schemas["ReadingAssistantSettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  deleteNeuTTSVoice: {
    path: {
      id: string;
    };
    header?: {
      "X-Lampbean-Owner"?: string;
    };
    body: {
      revision: number;
    };
    responses: {
      "200": Schemas["ReadingAssistantSettings"];
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "409": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
  setReadLater: {
    body: Schemas["ReadingListUpdate"];
    responses: {
      "204": void;
      "400": Schemas["ApiError"] | string;
      "401": Schemas["ApiError"] | string;
      "403": Schemas["ApiError"] | string;
      "404": Schemas["ApiError"] | string;
      "413": Schemas["ApiError"] | string;
      "415": Schemas["ApiError"] | string;
      "422": Schemas["ApiError"] | string;
      "500": Schemas["ApiError"] | string;
    };
  };
}

export interface Paths {
  "/api/v1/status": {
    get: Operations["getStatus"];
  };
  "/api/v1/auth/register": {
    post: Operations["register"];
  };
  "/api/v1/auth/login": {
    post: Operations["login"];
  };
  "/api/v1/auth/local": {
    post: Operations["exchangeLocalToken"];
  };
  "/api/v1/auth/logout": {
    post: Operations["logout"];
  };
  "/api/v1/me": {
    get: Operations["getMe"];
    patch: Operations["updateMe"];
  };
  "/api/v1/auth/sessions": {
    get: Operations["listSessions"];
  };
  "/api/v1/auth/sessions/{id}": {
    delete: Operations["revokeSession"];
  };
  "/api/v1/users": {
    get: Operations["listUsers"];
    post: Operations["createUser"];
  };
  "/api/v1/users/{id}": {
    get: Operations["getUser"];
    patch: Operations["updateUser"];
    delete: Operations["disableUser"];
  };
  "/api/v1/settings/registration": {
    get: Operations["getRegistrationSettings"];
    patch: Operations["updateRegistrationSettings"];
  };
  "/api/v1/invites": {
    get: Operations["listInvites"];
    post: Operations["createInvite"];
  };
  "/api/v1/invites/{id}": {
    delete: Operations["revokeInvite"];
  };
  "/api/v1/keys": {
    get: Operations["listKeys"];
    post: Operations["createKey"];
  };
  "/api/v1/keys/{id}": {
    delete: Operations["revokeKey"];
  };
  "/api/v1/devices": {
    get: Operations["listDevices"];
  };
  "/api/v1/devices/{id}": {
    put: Operations["nameDevice"];
  };
  "/api/v1/docs": {
    get: Operations["listDocuments"];
    post: Operations["importDocument"];
    delete: Operations["trashDocuments"];
  };
  "/api/v1/docs/{id}": {
    get: Operations["getDocument"];
    patch: Operations["updateDocument"];
    delete: Operations["trashDocument"];
  };
  "/api/v1/trash": {
    get: Operations["listTrash"];
    delete: Operations["purgeTrash"];
  };
  "/api/v1/trash/{id}/restore": {
    post: Operations["restoreDocument"];
  };
  "/api/v1/collections": {
    get: Operations["listCollections"];
    post: Operations["createCollection"];
  };
  "/api/v1/collections/{id}": {
    get: Operations["getCollection"];
    patch: Operations["renameCollection"];
    delete: Operations["deleteCollection"];
  };
  "/api/v1/collections/{id}/docs": {
    get: Operations["listCollectionDocuments"];
    post: Operations["addCollectionDocuments"];
    delete: Operations["removeCollectionDocuments"];
  };
  "/api/v1/collections/{id}/docs/{doc_id}": {
    put: Operations["addCollectionDocument"];
    delete: Operations["removeCollectionDocument"];
  };
  "/api/v1/search": {
    get: Operations["searchLibrary"];
  };
  "/api/v1/annotations": {
    get: Operations["listAnnotations"];
  };
  "/api/v1/docs/{id}/annotations": {
    get: Operations["listDocumentAnnotations"];
    post: Operations["createAnnotation"];
  };
  "/api/v1/docs/{id}/annotations/{aid}": {
    get: Operations["getAnnotation"];
    patch: Operations["editAnnotation"];
    delete: Operations["deleteAnnotation"];
  };
  "/api/v1/export/notes": {
    get: Operations["exportNotes"];
  };
  "/api/v1/docs/{id}/notes.md": {
    get: Operations["exportDocumentNotes"];
  };
  "/api/v1/docs/{id}/progress": {
    get: Operations["getProgress"];
    put: Operations["saveProgress"];
  };
  "/api/v1/sessions/heartbeat": {
    post: Operations["heartbeat"];
  };
  "/api/v1/stats/daily": {
    get: Operations["getDailyStats"];
  };
  "/api/v1/stats/books": {
    get: Operations["getBookStats"];
  };
  "/api/v1/stats/goal": {
    get: Operations["getDailyGoal"];
    put: Operations["setDailyGoal"];
  };
  "/api/v1/stats": {
    delete: Operations["clearReadingStats"];
  };
  "/api/v1/sync/pull": {
    post: Operations["pullChanges"];
  };
  "/api/v1/sync/push": {
    post: Operations["pushChanges"];
  };
  "/api/v1/docs/{id}/file": {
    get: Operations["downloadDocument"];
  };
  "/api/v1/docs/{id}/cover": {
    get: Operations["getCover"];
  };
  "/api/v1/docs/{id}/toc": {
    get: Operations["getToc"];
  };
  "/api/v1/docs/{id}/sections": {
    get: Operations["getSectionBatch"];
  };
  "/api/v1/docs/{id}/sections/{index}": {
    get: Operations["getSection"];
  };
  "/api/v1/docs/{id}/resources/{name}": {
    get: Operations["getResource"];
  };
  "/api/v1/docs/{id}/pages/{index}/text": {
    get: Operations["getPageText"];
  };
  "/api/v1/docs/{id}/pages/{index}/layout": {
    get: Operations["getPageLayout"];
    post: Operations["previewPageLayout"];
  };
  "/api/v1/docs/{id}/pages/{index}/img": {
    get: Operations["renderPage"];
  };
  "/api/v1/jobs": {
    get: Operations["listJobs"];
  };
  "/api/v1/jobs/{id}/{action}": {
    post: Operations["controlJob"];
  };
  "/api/v1/docs/{id}/ocr": {
    post: Operations["requestOcr"];
  };
  "/api/v1/ocr/languages": {
    get: Operations["listOcrLanguages"];
  };
  "/api/v1/docs/{id}/searchable.pdf": {
    get: Operations["exportSearchablePdf"];
  };
  "/api/v1/docs/{id}/annotated.pdf": {
    get: Operations["exportAnnotatedPdf"];
  };
  "/api/v1/fonts": {
    get: Operations["listFonts"];
    post: Operations["uploadFont"];
  };
  "/api/v1/fonts/{id}/file": {
    get: Operations["downloadFont"];
  };
  "/api/v1/fonts/{id}": {
    patch: Operations["setFontSharing"];
    delete: Operations["deleteFont"];
  };
  "/api/v1/transfer/sessions": {
    post: Operations["startTransfer"];
  };
  "/api/v1/transfer/code": {
    post: Operations["lookupTransferCode"];
  };
  "/api/v1/transfer/lan": {
    get: Operations["getLanStatus"];
    post: Operations["startLanReceiver"];
  };
  "/api/v1/transfer/lan/{id}": {
    delete: Operations["closeLanReceiver"];
  };
  "/api/v1/transfer/lan/send": {
    post: Operations["sendLanBook"];
  };
  "/upload": {
    post: Operations["uploadToLanReceiver"];
  };
  "/api/v1/transfer/sessions/{id}": {
    get: Operations["getTransfer"];
    delete: Operations["closeTransfer"];
  };
  "/api/v1/transfer/sessions/{id}/approve": {
    post: Operations["approveTransfer"];
  };
  "/api/v1/transfer/sessions/{id}/uploads": {
    post: Operations["createTransferUpload"];
  };
  "/api/v1/transfer/uploads/{id}": {
    get: Operations["getUploadOffset"];
  };
  "/api/v1/transfer/uploads/{id}/chunks/{n}": {
    put: Operations["putUploadChunk"];
  };
  "/api/v1/transfer/uploads/{id}/finish": {
    post: Operations["finishTransferUpload"];
  };
  "/api/v1/transfer/qr": {
    post: Operations["renderTransferQr"];
  };
  "/api/v1/kosync/link": {
    post: Operations["linkKoReader"];
  };
  "/kosync/users/auth": {
    get: Operations["authenticateKoReader"];
  };
  "/kosync/syncs/progress": {
    put: Operations["saveKoProgress"];
  };
  "/kosync/syncs/progress/{id}": {
    get: Operations["getKoProgress"];
  };
  "/opds": {
    get: Operations["getOpds"];
  };
  "/opds/": {
    get: Operations["getOpdsWithSlash"];
  };
  "/api/v1/events": {
    get: Operations["subscribeEvents"];
  };
  "/api/v1/bridge": {
    post: Operations["createBridge"];
  };
  "/bridge/{code}": {
    get: Operations["redeemBridge"];
  };
  "/": {
    get: Operations["openShell"];
  };
  "/reader": {
    get: Operations["openReader"];
  };
  "/import": {
    get: Operations["openImport"];
  };
  "/transfer": {
    get: Operations["openTransferPage"];
  };
  "/assets/{path}": {
    get: Operations["getAsset"];
  };
  "/logo.png": {
    get: Operations["getLogo"];
  };
  "/sw.js": {
    get: Operations["getServiceWorker"];
  };
  "/offline-shell.json": {
    get: Operations["listOfflineShellAssets"];
  };
  "/{shell_path}": {
    get: Operations["getShellAsset"];
  };
  "/health": {
    get: Operations["getHealth"];
  };
  "/api/v1/admin/metrics": {
    get: Operations["getAdminMetrics"];
  };
  "/metrics": {
    get: Operations["getMetrics"];
  };
  "/openapi.json": {
    get: Operations["getOpenApi"];
  };
  "/api/v1/folders": {
    get: Operations["listFolders"];
    post: Operations["createFolder"];
  };
  "/api/v1/folders/{id}": {
    get: Operations["getFolder"];
    patch: Operations["updateFolder"];
    delete: Operations["deleteFolder"];
  };
  "/api/v1/folders/books": {
    put: Operations["moveBooksToFolder"];
  };
  "/setup": {
    get: Operations["openSetup"];
  };
  "/login": {
    get: Operations["openLogin"];
  };
  "/join": {
    get: Operations["openRegistration"];
  };
  "/notes": {
    get: Operations["openNotes"];
  };
  "/stats": {
    get: Operations["openStats"];
  };
  "/settings": {
    get: Operations["openSettings"];
  };
  "/admin": {
    get: Operations["openAdmin"];
  };
  "/index.html": {
    get: Operations["openLibraryIndex"];
  };
  "/api/v1/me/password": {
    post: Operations["changePassword"];
  };
  "/api/v1/me/avatar": {
    get: Operations["getAvatar"];
    put: Operations["putAvatar"];
    delete: Operations["removeAvatar"];
  };
  "/api/v1/folders/group": {
    post: Operations["groupBooksInFolder"];
  };
  "/api/v1/uploads/limits": {
    get: Operations["getAccountUploadLimits"];
  };
  "/api/v1/uploads": {
    post: Operations["beginAccountUpload"];
  };
  "/api/v1/uploads/{id}": {
    get: Operations["getAccountUpload"];
    delete: Operations["cancelAccountUpload"];
  };
  "/api/v1/uploads/{id}/chunks/{n}": {
    put: Operations["putAccountUploadChunk"];
  };
  "/api/v1/uploads/{id}/finish": {
    post: Operations["finishAccountUpload"];
  };
  "/api/v1/remote/plugins": {
    get: Operations["listStoragePlugins"];
  };
  "/api/v1/remote/plugins/{id}": {
    put: Operations["setStoragePlugin"];
  };
  "/api/v1/remote/sources": {
    get: Operations["listRemoteSources"];
    post: Operations["createRemoteSource"];
  };
  "/api/v1/remote/sources/{id}": {
    delete: Operations["disconnectRemoteSource"];
  };
  "/api/v1/remote/sources/{id}/sync": {
    post: Operations["scanRemoteSource"];
  };
  "/api/v1/remote/books": {
    get: Operations["listRemoteBooks"];
  };
  "/api/v1/remote/books/{id}/download": {
    post: Operations["downloadRemoteBook"];
  };
  "/api/v1/remote/history": {
    get: Operations["listRemoteDownloads"];
    delete: Operations["clearRemoteDownloads"];
  };
  "/api/v1/remote/onedrive/authorize": {
    post: Operations["startOneDriveAuthorization"];
  };
  "/api/v1/remote/onedrive/authorize/{id}": {
    post: Operations["pollOneDriveAuthorization"];
  };
  "/api/v1/remote/zlibrary/sources": {
    post: Operations["connectZLibrary"];
  };
  "/api/v1/remote/zlibrary/sources/{id}": {
    get: Operations["getZLibrarySettings"];
    put: Operations["updateZLibrary"];
  };
  "/api/v1/remote/zlibrary/sources/{id}/search": {
    post: Operations["searchZLibrary"];
  };
  "/api/v1/remote/zlibrary/sources/{id}/books": {
    post: Operations["selectZLibraryBook"];
  };
  "/mcp": {
    post: Operations["mcpRequest"];
  };
  "/api/v1/plugins/reading-plan": {
    get: Operations["getReadingPlanPlugin"];
    put: Operations["toggleReadingPlanPlugin"];
  };
  "/api/v1/reading-plan": {
    put: Operations["saveReadingPlan"];
  };
  "/api/v1/plugins/assistant": {
    get: Operations["getReadingAssistant"];
    put: Operations["toggleReadingAssistant"];
  };
  "/api/v1/plugins/assistant/text": {
    post: Operations["testAssistantText"];
    delete: Operations["removeAssistantText"];
  };
  "/api/v1/plugins/assistant/speech": {
    post: Operations["testAssistantSpeech"];
    delete: Operations["removeAssistantSpeech"];
  };
  "/api/v1/plugins/assistant/voices": {
    post: Operations["listAssistantEdgeVoices"];
  };
  "/api/v1/docs/{id}/assistant/ask": {
    post: Operations["askReadingAssistant"];
  };
  "/api/v1/docs/{id}/assistant/speak": {
    post: Operations["narrateBookPart"];
  };
  "/api/v1/dictionary/convert": {
    post: Operations["convertReaderDictionary"];
  };
  "/api/v1/plugins": {
    get: Operations["listPluginDescriptors"];
  };
  "/api/v1/plugins/device-send": {
    get: Operations["getDeviceDelivery"];
  };
  "/api/v1/plugins/device-send/{kind}/enabled": {
    put: Operations["toggleDeviceDelivery"];
  };
  "/api/v1/plugins/device-send/kindle/settings": {
    put: Operations["saveKindleDelivery"];
  };
  "/api/v1/plugins/device-send/boox/settings": {
    put: Operations["saveBooxDelivery"];
  };
  "/api/v1/plugins/device-send/boox/discover": {
    post: Operations["discoverBooxDevices"];
  };
  "/api/v1/docs/{id}/send/{kind}": {
    post: Operations["deliverBook"];
  };
  "/api/v1/plugins/assistant/neutts": {
    put: Operations["installNeuTTS"];
  };
  "/api/v1/plugins/assistant/neutts/voices": {
    post: Operations["extractNeuTTSVoice"];
  };
  "/api/v1/plugins/assistant/neutts/voices/{id}": {
    delete: Operations["deleteNeuTTSVoice"];
  };
  "/api/v1/reading-list/books": {
    put: Operations["setReadLater"];
  };
}

export type EndpointPath = keyof Paths;

/** Each security alternative lists the credentials required together. */
export const endpoints = {
  /** Read the instance mode and bootstrap state */
  getStatus: { method: "GET", path: "/api/v1/status", servers: ["/"], security: [] },
  /** Register the first administrator or a permitted account */
  register: { method: "POST", path: "/api/v1/auth/register", servers: ["/"], security: [], mode: "server" },
  /** Sign in with a name and password */
  login: { method: "POST", path: "/api/v1/auth/login", servers: ["/"], security: [], mode: "server" },
  /** Redeem a single-use launcher token */
  exchangeLocalToken: { method: "POST", path: "/api/v1/auth/local", servers: ["/"], security: [[], ["LocalBootstrap"]], mode: "local" },
  /** Revoke the current session */
  logout: { method: "POST", path: "/api/v1/auth/logout", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read your profile */
  getMe: { method: "GET", path: "/api/v1/me", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Update your nickname, IANA time zone or locale */
  updateMe: { method: "PATCH", path: "/api/v1/me", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List your unexpired sessions */
  listSessions: { method: "GET", path: "/api/v1/auth/sessions", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Revoke one of your sessions */
  revokeSession: { method: "DELETE", path: "/api/v1/auth/sessions/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List server accounts */
  listUsers: { method: "GET", path: "/api/v1/users", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** Create a server account */
  createUser: { method: "POST", path: "/api/v1/users", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** Read a server account */
  getUser: { method: "GET", path: "/api/v1/users/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** Edit role, quota, password or account settings */
  updateUser: { method: "PATCH", path: "/api/v1/users/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** Disable an account and revoke its credentials */
  disableUser: { method: "DELETE", path: "/api/v1/users/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** Read the public signup setting */
  getRegistrationSettings: { method: "GET", path: "/api/v1/settings/registration", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** Enable or close public member registration */
  updateRegistrationSettings: { method: "PATCH", path: "/api/v1/settings/registration", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** List your outstanding invitations */
  listInvites: { method: "GET", path: "/api/v1/invites", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** Issue a one-use invitation valid for one day */
  createInvite: { method: "POST", path: "/api/v1/invites", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** Revoke an invitation you issued */
  revokeInvite: { method: "DELETE", path: "/api/v1/invites/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin", mode: "server" },
  /** List your API keys without their secrets */
  listKeys: { method: "GET", path: "/api/v1/keys", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Issue a restricted API key */
  createKey: { method: "POST", path: "/api/v1/keys", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Revoke a user-owned API key */
  revokeKey: { method: "DELETE", path: "/api/v1/keys/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List your devices and last successful sync */
  listDevices: { method: "GET", path: "/api/v1/devices", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Register or rename your device */
  nameDevice: { method: "PUT", path: "/api/v1/devices/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List books on your active shelf */
  listDocuments: { method: "GET", path: "/api/v1/docs", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Import one publication into your library */
  importDocument: { method: "POST", path: "/api/v1/docs", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Move selected books to the 30-day trash atomically */
  trashDocuments: { method: "DELETE", path: "/api/v1/docs", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read document metadata and latest progress */
  getDocument: { method: "GET", path: "/api/v1/docs/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Change a book's title or authors */
  updateDocument: { method: "PATCH", path: "/api/v1/docs/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Move a book to the 30-day trash */
  trashDocument: { method: "DELETE", path: "/api/v1/docs/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List recoverable books */
  listTrash: { method: "GET", path: "/api/v1/trash", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Permanently remove the selected books from your trash */
  purgeTrash: { method: "DELETE", path: "/api/v1/trash", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Restore a trashed book against its owner's quota */
  restoreDocument: { method: "POST", path: "/api/v1/trash/{id}/restore", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List your manual book collections */
  listCollections: { method: "GET", path: "/api/v1/collections", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Create a named collection */
  createCollection: { method: "POST", path: "/api/v1/collections", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read a collection and its live book count */
  getCollection: { method: "GET", path: "/api/v1/collections/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Rename your collection */
  renameCollection: { method: "PATCH", path: "/api/v1/collections/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Remove the collection and its memberships */
  deleteCollection: { method: "DELETE", path: "/api/v1/collections/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List live books in a collection */
  listCollectionDocuments: { method: "GET", path: "/api/v1/collections/{id}/docs", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Add a selection of owned books atomically */
  addCollectionDocuments: { method: "POST", path: "/api/v1/collections/{id}/docs", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Remove a selection of owned books atomically */
  removeCollectionDocuments: { method: "DELETE", path: "/api/v1/collections/{id}/docs", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Add one live book idempotently */
  addCollectionDocument: { method: "PUT", path: "/api/v1/collections/{id}/docs/{doc_id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Remove one owned book idempotently */
  removeCollectionDocument: { method: "DELETE", path: "/api/v1/collections/{id}/docs/{doc_id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Search metadata, text, OCR and annotations using FTS5 */
  searchLibrary: { method: "GET", path: "/api/v1/search", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Search and filter your annotations */
  listAnnotations: { method: "GET", path: "/api/v1/annotations", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** List annotations in reading order */
  listDocumentAnnotations: { method: "GET", path: "/api/v1/docs/{id}/annotations", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Save a note, highlight or bookmark */
  createAnnotation: { method: "POST", path: "/api/v1/docs/{id}/annotations", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read an annotation and its sync version */
  getAnnotation: { method: "GET", path: "/api/v1/docs/{id}/annotations/{aid}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Edit an annotation, optionally relative to an observed version */
  editAnnotation: { method: "PATCH", path: "/api/v1/docs/{id}/annotations/{aid}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Soft-delete an annotation and emit a tombstone */
  deleteAnnotation: { method: "DELETE", path: "/api/v1/docs/{id}/annotations/{aid}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Export all notes or one book as Markdown or JSON */
  exportNotes: { method: "GET", path: "/api/v1/export/notes", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Download one book's Markdown notes */
  exportDocumentNotes: { method: "GET", path: "/api/v1/docs/{id}/notes.md", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Read the latest or device-specific position */
  getProgress: { method: "GET", path: "/api/v1/docs/{id}/progress", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Save a position for one device */
  saveProgress: { method: "PUT", path: "/api/v1/docs/{id}/progress", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Report foreground activity for one book and device */
  heartbeat: { method: "POST", path: "/api/v1/sessions/heartbeat", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read daily totals in the owner's time zone */
  getDailyStats: { method: "GET", path: "/api/v1/stats/daily", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Read accumulated seconds by book */
  getBookStats: { method: "GET", path: "/api/v1/stats/books", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Read daily goal, streak and today's progress */
  getDailyGoal: { method: "GET", path: "/api/v1/stats/goal", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Update daily minutes or enable activity tracking */
  setDailyGoal: { method: "PUT", path: "/api/v1/stats/goal", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Clear your reading statistics across devices */
  clearReadingStats: { method: "DELETE", path: "/api/v1/stats", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read changes strictly after an owner-scoped cursor */
  pullChanges: { method: "POST", path: "/api/v1/sync/pull", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Apply an atomic batch of idempotent offline changes */
  pushChanges: { method: "POST", path: "/api/v1/sync/push", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Download the original owned publication */
  downloadDocument: { method: "GET", path: "/api/v1/docs/{id}/file", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"], ["OpdsKey"]] },
  /** Fetch a publication cover or its generated SVG */
  getCover: { method: "GET", path: "/api/v1/docs/{id}/cover", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"], ["OpdsKey"]] },
  /** Read the table of contents */
  getToc: { method: "GET", path: "/api/v1/docs/{id}/toc", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Download consecutive sanitized sections for offline reading */
  getSectionBatch: { method: "GET", path: "/api/v1/docs/{id}/sections", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Read a sanitized reflow section */
  getSection: { method: "GET", path: "/api/v1/docs/{id}/sections/{index}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Fetch an embedded resource */
  getResource: { method: "GET", path: "/api/v1/docs/{id}/resources/{name}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Read normalized native or OCR text blocks */
  getPageText: { method: "GET", path: "/api/v1/docs/{id}/pages/{index}/text", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Analyze an owned page's crop and columns */
  getPageLayout: { method: "GET", path: "/api/v1/docs/{id}/pages/{index}/layout", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Analyze a client-rendered PNG of an owned page */
  previewPageLayout: { method: "POST", path: "/api/v1/docs/{id}/pages/{index}/layout", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Render a fixed-layout page */
  renderPage: { method: "GET", path: "/api/v1/docs/{id}/pages/{index}/img", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** List your persistent jobs */
  listJobs: { method: "GET", path: "/api/v1/jobs", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Pause, resume, retry or cancel a job */
  controlJob: { method: "POST", path: "/api/v1/jobs/{id}/{action}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Schedule optical character recognition */
  requestOcr: { method: "POST", path: "/api/v1/docs/{id}/ocr", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List installed OCR language identifiers */
  listOcrLanguages: { method: "GET", path: "/api/v1/ocr/languages", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Download an OCR-searchable PDF */
  exportSearchablePdf: { method: "GET", path: "/api/v1/docs/{id}/searchable.pdf", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Export an owned PDF with this reader’s annotations */
  exportAnnotatedPdf: { method: "GET", path: "/api/v1/docs/{id}/annotated.pdf", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** List the owner's and shared fonts */
  listFonts: { method: "GET", path: "/api/v1/fonts", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Upload a font or font collection */
  uploadFont: { method: "POST", path: "/api/v1/fonts", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Download a visible font file */
  downloadFont: { method: "GET", path: "/api/v1/fonts/{id}/file", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Set sharing on an owned font as administrator */
  setFontSharing: { method: "PATCH", path: "/api/v1/fonts/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin" },
  /** Remove an owned font face */
  deleteFont: { method: "DELETE", path: "/api/v1/fonts/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Start a ten-minute transfer approval session */
  startTransfer: { method: "POST", path: "/api/v1/transfer/sessions", servers: ["/"], security: [] },
  /** Look up a pending transfer by its eight-digit code */
  lookupTransferCode: { method: "POST", path: "/api/v1/transfer/code", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List local interfaces and the owner’s active receiver */
  getLanStatus: { method: "GET", path: "/api/v1/transfer/lan", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], mode: "local" },
  /** Open a ten-minute TLS receiver on a private interface */
  startLanReceiver: { method: "POST", path: "/api/v1/transfer/lan", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], mode: "local" },
  /** Close the paired TLS receiver */
  closeLanReceiver: { method: "DELETE", path: "/api/v1/transfer/lan/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], mode: "local" },
  /** Send book bytes from the local reader to a paired receiver */
  sendLanBook: { method: "POST", path: "/api/v1/transfer/lan/send", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], mode: "local" },
  /** Upload one book to the pinned private TLS receiver */
  uploadToLanReceiver: { method: "POST", path: "/upload", servers: ["https://{receiver}"], security: [["LanUploadToken"]] },
  /** Inspect the sending device and approval state */
  getTransfer: { method: "GET", path: "/api/v1/transfer/sessions/{id}", servers: ["/"], security: [["TransferSender"], ["TransferCode"]] },
  /** Close the sender's transfer session */
  closeTransfer: { method: "DELETE", path: "/api/v1/transfer/sessions/{id}", servers: ["/"], security: [["TransferSender"]] },
  /** Approve a pending transfer into your library */
  approveTransfer: { method: "POST", path: "/api/v1/transfer/sessions/{id}/approve", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Reserve a file in an approved transfer */
  createTransferUpload: { method: "POST", path: "/api/v1/transfer/sessions/{id}/uploads", servers: ["/"], security: [["TransferSender"]] },
  /** Read the resumable upload offset */
  getUploadOffset: { method: "GET", path: "/api/v1/transfer/uploads/{id}", servers: ["/"], security: [["TransferSender"]] },
  /** Store a chunk or replay its identical bytes */
  putUploadChunk: { method: "PUT", path: "/api/v1/transfer/uploads/{id}/chunks/{n}", servers: ["/"], security: [["TransferSender"]] },
  /** Import an assembled file for the approving owner */
  finishTransferUpload: { method: "POST", path: "/api/v1/transfer/uploads/{id}/finish", servers: ["/"], security: [["TransferSender"]] },
  /** Render a transfer QR code */
  renderTransferQr: { method: "POST", path: "/api/v1/transfer/qr", servers: ["/"], security: [] },
  /** Create or rotate separate KOReader credentials */
  linkKoReader: { method: "POST", path: "/api/v1/kosync/link", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Validate KOReader credentials */
  authenticateKoReader: { method: "GET", path: "/kosync/users/auth", servers: ["/"], security: [["KoUser", "KoKey"]] },
  /** Save a KOReader position */
  saveKoProgress: { method: "PUT", path: "/kosync/syncs/progress", servers: ["/"], security: [["KoUser", "KoKey"]] },
  /** Read a KOReader position by document fingerprint */
  getKoProgress: { method: "GET", path: "/kosync/syncs/progress/{id}", servers: ["/"], security: [["KoUser", "KoKey"]] },
  /** Fetch the owner's OPDS Atom feed */
  getOpds: { method: "GET", path: "/opds", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"], ["OpdsKey"]] },
  /** Fetch the owner's OPDS Atom feed */
  getOpdsWithSlash: { method: "GET", path: "/opds/", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"], ["OpdsKey"]] },
  /** Upgrade to the owner-scoped reader event stream */
  subscribeEvents: { method: "GET", path: "/api/v1/events", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Create a 30-second single-use same-origin handoff */
  createBridge: { method: "POST", path: "/api/v1/bridge", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Redeem a short-lived handoff */
  redeemBridge: { method: "GET", path: "/bridge/{code}", servers: ["/"], security: [] },
  /** Open the web shell or redeem a launcher token */
  openShell: { method: "GET", path: "/", servers: ["/"], security: [] },
  /** Open the reader shell */
  openReader: { method: "GET", path: "/reader", servers: ["/"], security: [] },
  /** Open the browser import page */
  openImport: { method: "GET", path: "/import", servers: ["/"], security: [] },
  /** Open the transfer approval and upload page */
  openTransferPage: { method: "GET", path: "/transfer", servers: ["/"], security: [] },
  /** Read an embedded reader or shell asset */
  getAsset: { method: "GET", path: "/assets/{path}", servers: ["/"], security: [] },
  /** Read the product logo */
  getLogo: { method: "GET", path: "/logo.png", servers: ["/"], security: [] },
  /** Read the service worker */
  getServiceWorker: { method: "GET", path: "/sw.js", servers: ["/"], security: [] },
  /** List the shell assets for offline use */
  listOfflineShellAssets: { method: "GET", path: "/offline-shell.json", servers: ["/"], security: [] },
  /** Read a bundled shell asset via the static fallback */
  getShellAsset: { method: "GET", path: "/{shell_path}", servers: ["/"], security: [] },
  /** Read service health */
  getHealth: { method: "GET", path: "/health", servers: ["/"], security: [] },
  /** Read the administrator service overview */
  getAdminMetrics: { method: "GET", path: "/api/v1/admin/metrics", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin" },
  /** Read aggregate Prometheus metrics */
  getMetrics: { method: "GET", path: "/metrics", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], role: "admin" },
  /** Read the public OpenAPI 3.1 contract */
  getOpenApi: { method: "GET", path: "/openapi.json", servers: ["/"], security: [] },
  /** List your folder tree */
  listFolders: { method: "GET", path: "/api/v1/folders", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Create a shelf folder */
  createFolder: { method: "POST", path: "/api/v1/folders", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Get an owned folder */
  getFolder: { method: "GET", path: "/api/v1/folders/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"], ["ReadKey"]] },
  /** Rename or move a folder */
  updateFolder: { method: "PATCH", path: "/api/v1/folders/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Delete a folder and promote its immediate contents */
  deleteFolder: { method: "DELETE", path: "/api/v1/folders/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Move selected books into a folder or back to root */
  moveBooksToFolder: { method: "PUT", path: "/api/v1/folders/books", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Open first administrator setup */
  openSetup: { method: "GET", path: "/setup", servers: ["/"], security: [] },
  /** Open the sign-in page */
  openLogin: { method: "GET", path: "/login", servers: ["/"], security: [] },
  /** Open public or invited registration */
  openRegistration: { method: "GET", path: "/join", servers: ["/"], security: [] },
  /** Open the notes page */
  openNotes: { method: "GET", path: "/notes", servers: ["/"], security: [] },
  /** Open reading statistics */
  openStats: { method: "GET", path: "/stats", servers: ["/"], security: [] },
  /** Open reader settings */
  openSettings: { method: "GET", path: "/settings", servers: ["/"], security: [] },
  /** Open account administration */
  openAdmin: { method: "GET", path: "/admin", servers: ["/"], security: [] },
  /** Open the browser library entry page */
  openLibraryIndex: { method: "GET", path: "/index.html", servers: ["/"], security: [] },
  /** Verify your current password, set a new one and revoke other client logins */
  changePassword: { method: "POST", path: "/api/v1/me/password", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]], mode: "server" },
  /** Read your current profile image */
  getAvatar: { method: "GET", path: "/api/v1/me/avatar", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Replace your profile image with a cropped thumbnail (2 MiB upload limit) */
  putAvatar: { method: "PUT", path: "/api/v1/me/avatar", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Remove your profile image */
  removeAvatar: { method: "DELETE", path: "/api/v1/me/avatar", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Create a named folder containing a target book and selected books */
  groupBooksInFolder: { method: "POST", path: "/api/v1/folders/group", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read the configured original-file and chunk limits in bytes */
  getAccountUploadLimits: { method: "GET", path: "/api/v1/uploads/limits", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Create or resume an upload for this account and exact file */
  beginAccountUpload: { method: "POST", path: "/api/v1/uploads", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read the durable consecutive byte count and completion receipt */
  getAccountUpload: { method: "GET", path: "/api/v1/uploads/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Discard an unfinished upload */
  cancelAccountUpload: { method: "DELETE", path: "/api/v1/uploads/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Append or replay a zero-based 2 MiB chunk, with a shorter final chunk */
  putAccountUploadChunk: { method: "PUT", path: "/api/v1/uploads/{id}/chunks/{n}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Verify the file digest and import it once into the owning shelf */
  finishAccountUpload: { method: "POST", path: "/api/v1/uploads/{id}/finish", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read the installed storage plugins, field schemas and this owner’s enablement */
  listStoragePlugins: { method: "GET", path: "/api/v1/remote/plugins", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Enable or disable a storage plugin for this owner */
  setStoragePlugin: { method: "PUT", path: "/api/v1/remote/plugins/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List owned connections without credentials */
  listRemoteSources: { method: "GET", path: "/api/v1/remote/sources", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Connect and scan a storage folder */
  createRemoteSource: { method: "POST", path: "/api/v1/remote/sources", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Disconnect a remote source and retain downloaded documents */
  disconnectRemoteSource: { method: "DELETE", path: "/api/v1/remote/sources/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Refresh a stored listing or test an online catalog connection */
  scanRemoteSource: { method: "POST", path: "/api/v1/remote/sources/{id}/sync", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List the enabled sources’ books and their current local copy IDs */
  listRemoteBooks: { method: "GET", path: "/api/v1/remote/books", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Import or re-download into the selected library folder */
  downloadRemoteBook: { method: "POST", path: "/api/v1/remote/books/{id}/download", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** List successful remote downloads for this account */
  listRemoteDownloads: { method: "GET", path: "/api/v1/remote/history", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Clear this account’s download history and retain its books */
  clearRemoteDownloads: { method: "DELETE", path: "/api/v1/remote/history", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Start Microsoft public-client device authorization */
  startOneDriveAuthorization: { method: "POST", path: "/api/v1/remote/onedrive/authorize", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Check a pending Microsoft device authorization */
  pollOneDriveAuthorization: { method: "POST", path: "/api/v1/remote/onedrive/authorize/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Verify and store an account connection */
  connectZLibrary: { method: "POST", path: "/api/v1/remote/zlibrary/sources", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read the connection settings without account or proxy credentials */
  getZLibrarySettings: { method: "GET", path: "/api/v1/remote/zlibrary/sources/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Verify and update an existing connection */
  updateZLibrary: { method: "PUT", path: "/api/v1/remote/zlibrary/sources/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Search a page of EPUB and PDF editions */
  searchZLibrary: { method: "POST", path: "/api/v1/remote/zlibrary/sources/{id}/search", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Prepare a selected edition for import into the library */
  selectZLibraryBook: { method: "POST", path: "/api/v1/remote/zlibrary/sources/{id}/books", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Send one MCP request or notification over Streamable HTTP */
  mcpRequest: { method: "POST", path: "/mcp", servers: ["/"], security: [["McpKey"]] },
  /** Read the account reading plan and today’s recorded time */
  getReadingPlanPlugin: { method: "GET", path: "/api/v1/plugins/reading-plan", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Enable or disable the account reading plan */
  toggleReadingPlanPlugin: { method: "PUT", path: "/api/v1/plugins/reading-plan", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Create or update the enabled daily reading plan */
  saveReadingPlan: { method: "PUT", path: "/api/v1/reading-plan", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Read current owner’s plugin and tested configurations */
  getReadingAssistant: { method: "GET", path: "/api/v1/plugins/assistant", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Enable or disable the reading assistant */
  toggleReadingAssistant: { method: "PUT", path: "/api/v1/plugins/assistant", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Test the text provider and save on success */
  testAssistantText: { method: "POST", path: "/api/v1/plugins/assistant/text", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Remove the text provider */
  removeAssistantText: { method: "DELETE", path: "/api/v1/plugins/assistant/text", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Test the speech provider, save and return a preview on success */
  testAssistantSpeech: { method: "POST", path: "/api/v1/plugins/assistant/speech", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Remove the speech provider */
  removeAssistantSpeech: { method: "DELETE", path: "/api/v1/plugins/assistant/speech", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Fetch selectable voices from a Cloudflare Edge TTS Worker */
  listAssistantEdgeVoices: { method: "POST", path: "/api/v1/plugins/assistant/voices", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Ask about one owned book or find passages with generated keywords */
  askReadingAssistant: { method: "POST", path: "/api/v1/docs/{id}/assistant/ask", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Synthesize a bounded clip of owned book text */
  narrateBookPart: { method: "POST", path: "/api/v1/docs/{id}/assistant/speak", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Convert a text-only MDict or StarDict import for offline lookup */
  convertReaderDictionary: { method: "POST", path: "/api/v1/dictionary/convert", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Enumerate built-in and storage plugin scopes and access */
  listPluginDescriptors: { method: "GET", path: "/api/v1/plugins", servers: ["/"], security: [] },
  /** Read the current account’s device delivery settings */
  getDeviceDelivery: { method: "GET", path: "/api/v1/plugins/device-send", servers: ["/"], security: [] },
  /** Enable or disable a delivery plugin */
  toggleDeviceDelivery: { method: "PUT", path: "/api/v1/plugins/device-send/{kind}/enabled", servers: ["/"], security: [] },
  /** Test SMTP and save Kindle delivery settings */
  saveKindleDelivery: { method: "PUT", path: "/api/v1/plugins/device-send/kindle/settings", servers: ["/"], security: [] },
  /** Save a BooxDrop subnet and default destination */
  saveBooxDelivery: { method: "PUT", path: "/api/v1/plugins/device-send/boox/settings", servers: ["/"], security: [] },
  /** Discover BooxDrop receivers within the saved subnet */
  discoverBooxDevices: { method: "POST", path: "/api/v1/plugins/device-send/boox/discover", servers: ["/"], security: [] },
  /** Send an owned book using the chosen device delivery plugin */
  deliverBook: { method: "POST", path: "/api/v1/docs/{id}/send/{kind}", servers: ["/"], security: [] },
  /** Install with explicit license acceptance or uninstall NeuTTS (admin or local) */
  installNeuTTS: { method: "PUT", path: "/api/v1/plugins/assistant/neutts", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Extract a private voice from an authorized recording */
  extractNeuTTSVoice: { method: "POST", path: "/api/v1/plugins/assistant/neutts/voices", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Delete an inactive private voice */
  deleteNeuTTSVoice: { method: "DELETE", path: "/api/v1/plugins/assistant/neutts/voices/{id}", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
  /** Add owned books to the reading list or remove them */
  setReadLater: { method: "PUT", path: "/api/v1/reading-list/books", servers: ["/"], security: [["SessionBearer"], ["SessionCookie"]] },
} as const;
