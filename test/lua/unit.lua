-- The Lua unit suite: the runner owns the coverage plumbing, and each spec runs in this order.
local run = dofile 'test/lua/runner.lua'
run({
  'test/lua/core.lua',
  'test/lua/installer.lua',
  'test/lua/failures.lua',
  'test/lua/copy.lua',
  'test/lua/behaviour-unit.lua',
})
