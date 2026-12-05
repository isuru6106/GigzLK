CREATE TABLE chat_conversation (
 id uuid PRIMARY KEY,
 assignment_id varchar(200) COLLATE "C" NOT NULL UNIQUE,
 worker_id varchar(200) COLLATE "C" NOT NULL,
 publisher_id varchar(200) COLLATE "C" NOT NULL,
 CHECK (worker_id <> publisher_id)
);
CREATE TABLE chat_message (
 conversation_id uuid NOT NULL REFERENCES chat_conversation(id) ON DELETE RESTRICT,
 sequence bigint GENERATED ALWAYS AS IDENTITY,
 sender_id varchar(200) COLLATE "C" NOT NULL,
 request_id uuid NOT NULL,
 body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (conversation_id, sequence),
 UNIQUE (conversation_id, sender_id, request_id)
);
