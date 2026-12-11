-- Irreversible merge: once 调距叉 and 侧移器 are combined under mall-c151,
-- there is no record of which product originally belonged to mall-c152.
-- Rolling back the taxonomy (code) restores the two leaf names, but products
-- keep the surviving key mall-c151 (shown as 调距叉 again). No data rewrite.
SELECT 1;
