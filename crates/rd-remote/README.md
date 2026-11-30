# Storage adapters

Lampbean asks a `RemoteData` implementation for a complete listing of book metadata and a stream of bytes for a selected path. The optional `stat` method reads the current object metadata. Remote paths are relative to the connection’s chosen root. An interrupted scan returns an error so the library can keep its preceding snapshot.

The bundled cloud storage adapters use Apache OpenDAL 0.59 and activate through Rutis. To add an OpenDAL HTTP service, enable its Cargo feature in this crate and register its typed `Configurator` in `src/catalog.rs`. Supply the owner-editable fields, authentication requirements and upstream operation that streams book contents. Confirm the service supports listing and reading, returns a complete bounded listing, and uses the shared HTTP transport. Use explicit owner credentials for services that also support machine credentials.

The OPDS adapter accepts a catalog feed URL and optional HTTP Basic credentials. It follows navigation and pagination in OPDS 1.x Atom and OPDS 2 JSON catalogs, including groups and catalog directories. Relative links resolve against the final feed URL and inherited Atom `xml:base`. Direct and open-access acquisitions appear in supported formats. Catalog traversal is limited to 256 pages, 10,000 entries, 64 MiB of feed data, and two minutes. Downloads resolve the current acquisition link from the catalog, so signed download URLs stay out of the persisted listing and history. Lending, purchases, indirect acquisitions, and DRM are outside this adapter’s scope.

A platform with different API semantics can implement `RemoteData` directly and call `register_provider` once at process startup. The factory receives the validated options and the private-network policy. A registration feeds the existing plugin settings form, authenticated routes and both shelves. The integration test registers a separate channel and opens it with two independent configurations. [Extension example](tests/providers.rs)

Credential persistence, folder placement, download history and content deduplication belong to the library. The adapters only need access to the owner-selected remote source.
