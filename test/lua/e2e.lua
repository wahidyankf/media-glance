-- The end-to-end installer test. It installs the plugin's matching release for this host over the real network, into a
-- real temporary directory, through the installer's own checksum verification, then checks the published binary.
-- Only the scheduled workflow runs it: nvim --headless -u NONE -l test/lua/e2e.lua

-- @scenario specs/behaviours/installer.feature: Install fetches the binary and its checksum file from the release
-- @scenario specs/behaviours/installer.feature: Install accepts a checksum file holding one digest and the asset name
-- @scenario specs/behaviours/installer.feature: Install publishes a verified binary into the versioned cache

vim.opt.rtp:prepend(vim.fn.getcwd())
local installer = require 'media-glance.install'
local directory = vim.fn.tempname()

local function check()
  local path, failure = installer.install(directory)
  assert(path, 'install failed: ' .. tostring(failure))
  assert(failure == nil, 'a successful install returned a failure reason: ' .. tostring(failure))
  assert(vim.fn.executable(path) == 1, 'installed binary is not executable: ' .. path)
  local probe = vim.system({ path, 'version', '--json' }, { text = true, timeout = 5000 }):wait(6000)
  assert(probe.code == 0, 'version probe failed: ' .. (probe.stderr or ''))
  local version = vim.json.decode(probe.stdout)
  assert(version.version == 'v0.6.0' and version.protocol == 1, 'installed binary reports: ' .. probe.stdout)
  print('installer end-to-end: ' .. path .. ' reports ' .. vim.trim(probe.stdout))
end

-- The cleanup runs whether or not the check passed, so a failed run leaves no installation behind.
local ok, result = xpcall(check, debug.traceback)
vim.fn.delete(directory, 'rf')
assert(vim.uv.fs_stat(directory) == nil, 'temporary directory was not removed: ' .. directory)
assert(ok, result)
