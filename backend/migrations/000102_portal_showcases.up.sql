CREATE TABLE portal_industries(id text PRIMARY KEY,names jsonb,icon text,cover text,rank integer,enabled boolean,version integer);
INSERT INTO portal_industries VALUES
('warehousing','{"zh":"仓储物流","en":"Warehousing & Logistics","ru":"Складская логистика"}','','',0,true,1),
('ports','{"zh":"港口码头","en":"Ports & Terminals","ru":"Порты и терминалы"}','','',1,true,1),
('construction','{"zh":"建筑施工","en":"Construction","ru":"Строительство"}','','',2,true,1),
('mining','{"zh":"矿山开采","en":"Mining","ru":"Горные работы"}','','',3,true,1),
('manufacturing','{"zh":"工业制造","en":"Industrial Manufacturing","ru":"Промышленность"}','','',4,true,1),
('agriculture','{"zh":"农林作业","en":"Agriculture & Forestry","ru":"Сельское и лесное хозяйство"}','','',5,true,1),
('roads','{"zh":"道路建设","en":"Road Construction","ru":"Дорожное строительство"}','','',6,true,1),
('parts','{"zh":"设备维修与配件供应","en":"Parts & Maintenance","ru":"Запчасти и обслуживание"}','','',7,true,1);
CREATE TABLE portal_showcases(code text PRIMARY KEY,kind text NOT NULL,draft jsonb NOT NULL,live jsonb,published_at timestamptz,version integer NOT NULL,verified boolean,notes text,status jsonb,updated_at timestamptz);
CREATE UNIQUE INDEX portal_showcase_slug ON portal_showcases(kind,(draft->>'slug'));
CREATE TABLE portal_showcase_relations(code text REFERENCES portal_showcases(code),kind text,target text,PRIMARY KEY(code,kind,target));
CREATE INDEX portal_reverse_relation ON portal_showcase_relations(kind,target);
CREATE TABLE portal_media(id text PRIMARY KEY,name text,original text,video boolean,bytes bigint,width integer,height integer,duration double precision,codec text,state text,auth text,notes text,source text,tags text,taken text,uploader text,audio boolean,subtitle boolean,poster double precision,focus integer,version integer,created_at timestamptz);
CREATE TABLE portal_media_variants(id text REFERENCES portal_media(id),name text,path text,PRIMARY KEY(id,name));
CREATE TABLE portal_media_jobs(id text PRIMARY KEY REFERENCES portal_media(id),until timestamptz,attempts integer,lease text);
CREATE TABLE portal_showcase_translation_jobs(id text PRIMARY KEY,until timestamptz,attempts integer,lease text,code text REFERENCES portal_showcases(code),field text);
CREATE INDEX portal_translation_due ON portal_showcase_translation_jobs(until);
