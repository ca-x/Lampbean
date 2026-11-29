//! ORM models for the reader's format-processing and transfer features.
//! The column constraints and indexes are created together in schema.sql.

pub(crate) mod font {
    use sea_orm::entity::prelude::*;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
    #[sea_orm(table_name = "reader_fonts")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub id: String,
        #[serde(skip_serializing)]
        pub user_id: String,
        #[serde(skip_serializing)]
        pub hash: String,
        pub face: i32,
        pub family: String,
        pub style: String,
        pub weight: i32,
        pub mime: String,
        pub size: i64,
        pub coverage: String,
        pub shared: bool,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub(crate) mod job {
    use sea_orm::entity::prelude::*;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
    #[sea_orm(table_name = "reader_jobs")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub id: String,
        #[serde(skip_serializing)]
        pub user_id: String,
        pub doc_id: String,
        pub kind: String,
        pub state: String,
        pub lang: String,
        pub page: Option<i32>,
        pub progress: i32,
        pub error: Option<String>,
        pub created: i64,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub(crate) mod transfer {
    use sea_orm::entity::prelude::*;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
    #[sea_orm(table_name = "reader_transfers")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub id: String,
        pub owner: Option<String>,
        pub device: String,
        pub peer: String,
        pub code_hash: String,
        pub sender_hash: String,
        pub state: String,
        pub expires: i64,
        pub files: i32,
        pub created: i64,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
pub(crate) mod upload {
    use sea_orm::entity::prelude::*;
    #[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
    #[sea_orm(table_name = "reader_uploads")]
    pub struct Model {
        #[sea_orm(primary_key, auto_increment = false)]
        pub id: String,
        pub transfer_id: String,
        pub name: String,
        pub size: i64,
        pub doc_id: Option<String>,
        pub received: i64,
    }
    #[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
    pub enum Relation {}
    impl ActiveModelBehavior for ActiveModel {}
}
