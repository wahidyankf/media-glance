local memory = dofile 'test/lua/memory-host.lua'
local installer = require 'media-glance.install'
local host = memory.new()
host:install()
local directory = '/memory/install-unit'
local failure_stage, commands, hash_command = nil, {}, 'shasum'
local hash = string.rep('a', 64)
local function use_tools()
  host.executables = {
    curl = failure_stage ~= 'no-curl',
    shasum = hash_command == 'shasum',
    sha256sum = hash_command == 'sha256sum',
  }
end
host.platform = { sysname = 'Darwin', machine = 'arm64' }
use_tools()
host:override('vim.fn.mkdir', function(path)
  if failure_stage == 'mkdir' then
    error 'mkdir failure'
  end
  return host:make_dirs(path)
end)
host:override('vim.uv.fs_chmod', function(path, mode)
  if failure_stage == 'chmod' then
    return nil, 'chmod failure'
  end
  return host:chmod(path, mode)
end)
host:override('vim.uv.fs_rename', function(from, to)
  if failure_stage == 'rename' then
    return nil, 'rename failure'
  end
  return host:rename(from, to)
end)
host:override('vim.fn.delete', function(path, flags)
  local result = host:remove(path, flags)
  return failure_stage == 'cleanup' and path:match 'install.lock$' and -1 or result
end)
host:override('vim.system', function(args, options)
  commands[#commands + 1] = args
  assert(options.timeout > 0, 'subprocess lacks timeout')
  if failure_stage == 'system-throw' then
    error 'system launch failed'
  end
  local result = { code = 0, stdout = '', stderr = '' }
  if args[1] == 'curl' then
    assert(args[2] == '--proto' and args[3] == '=https', 'download permits an insecure protocol')
    local destination, url = args[#args - 1], args[#args]
    assert(
      url:find('releases/download/v0.6.0/media-glance_v0.6.0_', 1, true),
      'installer did not download the matching release'
    )
    local checksum = url:match '%.sha256$'
    if (failure_stage == 'download' and not checksum) or (failure_stage == 'checksum-download' and checksum) then
      result.code, result.stderr = 22, 'HTTP failure'
    elseif checksum then
      local name = url:match '/([^/]+)%.sha256$'
      host:write_lines(destination, { failure_stage == 'checksum-shape' and 'invalid' or hash .. '  ' .. name })
    else
      host:write_lines(destination, { 'synthetic binary' })
    end
  elseif args[1] == 'shasum' or args[1] == 'sha256sum' then
    result.stdout = (failure_stage == 'checksum-mismatch' and string.rep('b', 64) or hash) .. '  ' .. args[#args]
    if failure_stage == 'hash' then
      result.code, result.stderr = 1, 'hash failure'
    end
  elseif args[2] == 'version' then
    result.stdout = failure_stage == 'version-json' and 'garbled'
      or vim.json.encode({
        version = failure_stage == 'version' and 'v9.9.9' or 'v0.6.0',
        protocol = 1,
      })
    if failure_stage == 'version-failed' then
      result.code, result.stderr = 1, 'version failure'
    end
  else
    error('unexpected installer command: ' .. vim.inspect(args))
  end
  return {
    wait = function()
      return result
    end,
  }
end)
local function run()
  local path, failure = installer.install 'relative'
  assert(not path and failure:find 'absolute', 'relative cache accepted')
  host.platform = { sysname = 'Windows', machine = 'x86_64' }
  path, failure = installer.install(directory)
  assert(not path and failure:find 'unsupported', 'Windows accepted')
  host.platform = { sysname = 'Darwin', machine = 'arm64' }
  -- @scenario specs/behaviours/installer.feature: Install accepts a checksum file holding one digest and the asset name
  path, failure = installer.install(directory)
  assert(
    path == directory .. '/v0.6.0/media-glance' and not failure,
    'matching release did not install into its versioned cache: ' .. tostring(failure)
  )
  host:remove(path)
  for _, stage in ipairs({
    'no-curl',
    'no-hash',
    'mkdir',
    'download',
    'checksum-download',
    'checksum-shape',
    'hash',
    'checksum-mismatch',
    'chmod',
    'version',
    'version-json',
    'version-failed',
    'rename',
    'cleanup',
    'system-throw',
  }) do
    failure_stage = stage
    hash_command = stage == 'no-hash' and '' or 'shasum'
    use_tools()
    path, failure = installer.install(directory)
    assert(not path and type(failure) == 'string', 'installer accepted failure: ' .. stage)
    assert(not host:stat(directory .. '/v0.6.0/install.lock'), 'failed install left lock: ' .. stage)
    if stage ~= 'cleanup' then
      assert(not host:stat(directory .. '/v0.6.0/media-glance'), 'failed install published binary: ' .. stage)
    else
      host:remove(directory .. '/v0.6.0/media-glance')
    end
  end
  failure_stage, hash_command = nil, 'shasum'
  use_tools()
  assert(host:make_dir(directory .. '/v0.6.0/install.lock', 448))
  path, failure = installer.install(directory)
  assert(not path and failure:find 'locked', 'concurrent install bypassed lock')
  host:remove(directory .. '/v0.6.0/install.lock', 'rf')
  path, failure = installer.install(directory)
  assert(path == directory .. '/v0.6.0/media-glance' and not failure, 'valid release was not installed')
  assert(host:executable(path) == 1, 'installed binary is not executable')
  -- @scenario specs/behaviours/editor-commands.feature: The installer uses sha256sum when shasum is not on the path
  host.platform = { sysname = 'Linux', machine = 'aarch64' }
  hash_command = 'sha256sum'
  use_tools()
  path, failure = installer.install(directory)
  assert(path and not failure, 'Linux SHA256SUM path failed')
  assert(commands[#commands][2] == 'version', 'binary was not version checked')
  print 'media-glance installer scenarios: OK'
end
local ok, failure = xpcall(run, debug.traceback)
host:restore()
assert(ok, failure)
