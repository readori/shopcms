-- Chinese content for local dev (migration 0040), so /zh screenshots show real
-- translated content. Idempotent UPDATEs keyed by slug; never used by tests.
UPDATE products
   SET name_zh = '经典棉质T恤',
       description_zh = '一件舒适的纯棉T恤，亲肤透气，四季百搭。'
 WHERE slug = 'sample-tee';
UPDATE products
   SET name_zh = '陶瓷马克杯',
       description_zh = '冷热饮皆宜的日常马克杯。'
 WHERE slug = 'sample-mug';
UPDATE categories SET name_zh = '服饰' WHERE slug = 'apparel';
UPDATE pages
   SET title_zh = '关于我们',
       body_zh = '# 关于我们' || char(10) || char(10) || '我们用心挑选每一件日常好物，让生活更温柔。'
 WHERE slug = 'about';
UPDATE menu_items
   SET label_zh = '服饰'
 WHERE target_type = 'category'
   AND target_id = (SELECT id FROM categories WHERE slug = 'apparel');
UPDATE menu_items
   SET label_zh = '关于我们'
 WHERE target_type = 'page'
   AND target_id = (SELECT id FROM pages WHERE slug = 'about');
