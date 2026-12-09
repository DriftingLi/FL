CREATE TABLE portal_product_number_counter (
    id integer PRIMARY KEY CHECK (id = 1),
    last_number bigint NOT NULL CHECK (last_number > 0)
);
