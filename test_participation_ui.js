const {test}=require('node:test'),assert=require('node:assert/strict');
const {dateLabel,participationRange}=require('./frontend/participation');
test('dates use local calendar days with Russian compact ranges',()=>{
 const previous=process.env.TZ;process.env.TZ='Europe/Moscow';
 try {
  assert.equal(dateLabel('2026-12-23T22:30:00Z'),'24 дек. 2026');
  assert.equal(participationRange(['2026-12-24T10:00:00Z','2026-12-20T10:00:00Z']),'20–24 дек. 2026');
  assert.equal(participationRange(['2026-12-23T22:30:00Z','2026-12-24T10:00:00Z']),'24 дек. 2026');
  assert.equal(participationRange(['2026-11-30T10:00:00Z','2026-12-02T10:00:00Z']),'30 нояб. – 2 дек. 2026');
  assert.equal(participationRange(['2026-12-31T10:00:00Z','2027-01-02T10:00:00Z']),'31 дек. 2026 – 2 янв. 2027');
  assert.equal(participationRange([null,'bad','']),'Дата неизвестна');
  process.env.TZ='America/Los_Angeles';assert.equal(dateLabel('2026-12-24T01:00:00Z'),'23 дек. 2026');
 } finally {if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});
