export const cases = [
  {
    id: 'missing-item',
    title: '查询不存在的库存商品返回 500',
    expected: 'GET /items/{id} returns HTTP 404 for an unknown item.',
    test: 'TestMissingItem',
    marker: 'ASSERT_MISSING_ITEM'
  },
  {
    id: 'stale-cache',
    title: '库存更新后读取到旧数量',
    expected: 'After priming Redis and updating an item from 2 to 5, the next GET returns 5.',
    test: 'TestCacheRefresh',
    marker: 'ASSERT_CACHE_REFRESH'
  },
  {
    id: 'missing-insert',
    title: 'PUT 新商品返回成功但数据库没有记录',
    expected: 'PUT creates the item and PostgreSQL stores the requested quantity.',
    test: 'TestPutCreatesItem',
    marker: 'ASSERT_PUT_CREATES'
  }
];
