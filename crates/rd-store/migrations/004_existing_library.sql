-- A version-1 library can already contain documents, positions and annotations.
-- Seed missing snapshots without renumbering an existing offline cursor or receipt.
INSERT INTO sync_log(user_id,entity,doc_id,id,op,millis,counter,device_id,data)
SELECT d.user_id,'document',d.id,d.id,
       CASE WHEN d.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
       coalesce(d.deleted_at,d.added_at)*1000,0,'server',
       json_object('id',d.id,'hash',d.hash,'title',d.title,'authors',d.authors,'lang',d.lang,
                   'format',d.format,'kind',d.kind,'pages',d.pages,'size',d.size,'added_at',d.added_at,
                   'deleted_at',d.deleted_at,'percent',d.percent,'cover_url',d.cover_url)
FROM store_documents d
WHERE NOT EXISTS (SELECT 1 FROM sync_log l WHERE l.user_id=d.user_id AND l.entity='document' AND l.doc_id=d.id AND l.id=d.id)
ORDER BY d.added_at,d.id;

INSERT INTO sync_log(user_id,entity,doc_id,id,op,millis,counter,device_id,data)
SELECT a.user_id,'annotation',a.doc_id,a.id,
       CASE WHEN a.deleted_at IS NULL THEN 'upsert' ELSE 'delete' END,
       coalesce(a.deleted_at,json_extract(a.data,'$.updated_at'),0)*1000,0,
       coalesce(json_extract(a.data,'$.device_id'),'server'),a.data
FROM annotations a
WHERE NOT EXISTS (SELECT 1 FROM sync_log l WHERE l.user_id=a.user_id AND l.entity='annotation' AND l.doc_id=a.doc_id AND l.id=a.id)
ORDER BY a.user_id,a.doc_id,a.id;

UPDATE annotations AS a SET data=json_set(data,'$.seq',
    (SELECT max(seq) FROM sync_log l WHERE l.user_id=a.user_id AND l.entity='annotation' AND l.doc_id=a.doc_id AND l.id=a.id));

INSERT INTO sync_log(user_id,entity,doc_id,id,op,millis,counter,device_id,data)
SELECT p.user_id,'progress',p.doc_id,p.device_id,'upsert',p.millis,p.counter,p.device_id,p.data
FROM progress p
WHERE NOT EXISTS (SELECT 1 FROM sync_log l WHERE l.user_id=p.user_id AND l.entity='progress' AND l.doc_id=p.doc_id AND l.id=p.device_id)
ORDER BY p.millis,p.counter,p.device_id;

INSERT INTO sync_log(user_id,entity,doc_id,id,op,millis,counter,device_id,data)
SELECT s.user_id,'session',s.doc_id,s.id,'upsert',s.last_at*1000,0,s.device_id,
       json_object('id',s.id,'doc_id',s.doc_id,'device_id',s.device_id,'started_at',s.started_at,
                   'last_at',s.last_at,'active_secs',s.active_secs,'page',s.page,
                   'active',json(CASE WHEN s.active THEN 'true' ELSE 'false' END),
                   'days',json((SELECT json_group_object(day,seconds) FROM reading_days rd
                               WHERE rd.user_id=s.user_id AND rd.doc_id=s.doc_id AND rd.session_id=s.id)))
FROM reading_sessions s
WHERE NOT EXISTS (SELECT 1 FROM sync_log l WHERE l.user_id=s.user_id AND l.entity='session' AND l.doc_id=s.doc_id AND l.id=s.id)
ORDER BY s.started_at,s.id;

INSERT INTO search_entries(user_id,doc_id,source,entry_id,locator,body,terms)
SELECT d.user_id,d.id,'metadata','title',
       CASE WHEN d.kind='fixed' THEN json_object('v',1,'kind','fixed','page',0)
            ELSE json_object('v',1,'kind','reflow','section',0,'para',0,'offset',0) END,
       d.title || ' ' || d.authors,''
FROM documents d WHERE true
ON CONFLICT(user_id,doc_id,source,entry_id) DO NOTHING;

INSERT INTO search_entries(user_id,doc_id,source,entry_id,locator,body,terms)
SELECT a.user_id,a.doc_id,'annotation',a.id,json_extract(a.data,'$.locator_start'),
       trim(coalesce(json_extract(a.data,'$.quote'),'') || ' ' || coalesce(json_extract(a.data,'$.note'),'')
         || ' ' || coalesce((SELECT group_concat(value,' ') FROM json_each(a.data,'$.tags')),'')),''
FROM annotations a WHERE a.deleted_at IS NULL
ON CONFLICT(user_id,doc_id,source,entry_id) DO NOTHING;
