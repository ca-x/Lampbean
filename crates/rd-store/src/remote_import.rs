//! The download receipt, its folder and the book become visible together.
use crate::{ApiError, Document, RemoteImport, Result, Tx, entities::documents, folders, library};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbBackend, EntityTrait, QueryFilter, Statement, sea_query::Expr,
};

impl RemoteImport {
    /// Return an already committed download, even when the reader cleared its visible history.
    pub async fn receipt(
        &self,
        db: &impl ConnectionTrait,
        owner: &str,
    ) -> Result<Option<Document>> {
        let sql = "SELECT object_id, folder_id, redownload, doc_id FROM remote_download_receipts
                   WHERE owner=? AND id=? AND expires_at>unixepoch()";
        let prior = db
            .query_one(Statement::from_sql_and_values(
                DbBackend::Sqlite,
                sql,
                [owner.into(), self.request_id.as_str().into()],
            ))
            .await?;
        let Some(row) = prior else {
            return Ok(None);
        };
        let object: String = row.try_get("", "object_id")?;
        let folder: Option<String> = row.try_get("", "folder_id")?;
        let again: bool = row.try_get("", "redownload")?;
        if object != self.object_id || folder != self.folder_id || again != self.redownload {
            return Err(ApiError::conflict("download request was already used"));
        }
        let id: String = row.try_get("", "doc_id")?;
        Ok(Some(library::owned(db, owner, &id).await?))
    }

    pub(super) async fn prepare(&self, tx: &Tx, owner: &str) -> Result<Option<Document>> {
        if let Some(prior) = self.receipt(tx, owner).await? {
            return Ok(Some(prior));
        }
        // The selected item, activation and folder must still match after the network read.
        let guard = "
            SELECT 1 FROM remote_objects o JOIN remote_sources s ON s.owner=o.owner AND s.id=o.source_id
            JOIN remote_plugins p ON p.owner=s.owner AND p.provider=s.provider
            WHERE o.owner=? AND o.id=? AND o.revision=? AND p.enabled=1 AND p.activation=?";
        let args = [
            owner.into(),
            self.object_id.as_str().into(),
            self.revision.into(),
            self.activation.into(),
        ];
        tx.query_one(Statement::from_sql_and_values(
            DbBackend::Sqlite,
            guard,
            args,
        ))
        .await?
        .ok_or_else(|| ApiError::conflict("cloud book changed; refresh the shelf"))?;
        if let Some(id) = &self.folder_id {
            folders::owned(tx, owner, id).await?;
        }
        Ok(None)
    }

    pub(super) async fn attach(&self, tx: &Tx, owner: &str, doc: &mut Document) -> Result<()> {
        if doc.folder_id != self.folder_id {
            folders::assign(tx, owner, &[&doc.id], self.folder_id.as_deref()).await?;
            doc.folder_id.clone_from(&self.folder_id);
        }
        if !doc.cloud_downloaded {
            documents::Entity::update_many()
                .col_expr(documents::Column::CloudDownloaded, Expr::value(true))
                .filter(documents::Column::UserId.eq(owner))
                .filter(documents::Column::Id.eq(&doc.id))
                .exec(tx)
                .await?;
            doc.cloud_downloaded = true;
        }
        tx.execute(Statement::from_sql_and_values(
            DbBackend::Sqlite,
            "UPDATE remote_objects SET doc_id=?,revision=revision+1 WHERE owner=? AND id=?",
            [
                doc.id.as_str().into(),
                owner.into(),
                self.object_id.as_str().into(),
            ],
        ))
        .await?;
        let history = "INSERT INTO remote_downloads(owner,id,doc_id,title,path,source_name,folder_name,redownload)
            SELECT o.owner,?,?,?,o.path,s.name,f.name,? FROM remote_objects o
            JOIN remote_sources s ON s.owner=o.owner AND s.id=o.source_id
            LEFT JOIN folders f ON f.user_id=o.owner AND f.id=?
            WHERE o.owner=? AND o.id=?";
        let args = [
            crate::new_id().into(),
            doc.id.as_str().into(),
            doc.title.as_str().into(),
            self.redownload.into(),
            self.folder_id.clone().into(),
            owner.into(),
            self.object_id.as_str().into(),
        ];
        tx.execute(Statement::from_sql_and_values(
            DbBackend::Sqlite,
            history,
            args,
        ))
        .await?;
        tx.execute_unprepared("DELETE FROM remote_download_receipts WHERE expires_at<=unixepoch()")
            .await?;
        let receipt =
            "INSERT INTO remote_download_receipts(owner,id,object_id,doc_id,folder_id,redownload)
                       VALUES(?,?,?,?,?,?)";
        let args = [
            owner.into(),
            self.request_id.as_str().into(),
            self.object_id.as_str().into(),
            doc.id.as_str().into(),
            self.folder_id.clone().into(),
            self.redownload.into(),
        ];
        tx.execute(Statement::from_sql_and_values(
            DbBackend::Sqlite,
            receipt,
            args,
        ))
        .await?;
        Ok(())
    }
}
