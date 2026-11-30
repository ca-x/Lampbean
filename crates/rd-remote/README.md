# Storage adapters

Lampbean asks a `RemoteData` implementation for a complete listing of book metadata and a stream of bytes for a selected path. The optional `stat` method reads the current object metadata. Remote paths are relative to the connection’s chosen root. An interrupted scan returns an error so the library can keep its preceding snapshot.

The bundled adapters use Apache OpenDAL 0.59 and activate through Rutis. To add an OpenDAL HTTP service, enable its Cargo feature in this crate and register its typed `Configurator` in `src/catalog.rs`. Supply the owner-editable fields, authentication requirements and upstream operation that streams book contents. Confirm the service supports listing and reading, returns a complete bounded listing, and uses the shared HTTP transport. Use explicit owner credentials for services that also support machine credentials.

A platform with different API semantics can implement `RemoteData` directly and call `register_provider` once at process startup. The factory receives the validated options and the private-network policy. A registration feeds the existing plugin settings form, authenticated routes and both shelves. The integration test registers a separate channel and opens it with two independent configurations. [Extension example](tests/providers.rs)

Credential persistence, folder placement, download history and content deduplication belong to the library. The adapters only need access to the owner-selected remote source.
