local repository = vim.uv.fs_realpath(vim.fn.getcwd())
local binary = repository .. '/build/media-glance'
assert(vim.fn.executable(binary) == 1, 'run pnpm run build explicitly before Lua integration')
local fixture = vim.fn.tempname() .. '-media-glance-host'
local workspace_name = '/workspace with spaces and a path longer than the narrow server picker'
local workspace, other, state = fixture .. workspace_name, fixture .. '/other', fixture .. '/state'
vim.fn.mkdir(workspace .. '/nested', 'p')
vim.fn.mkdir(other, 'p')
fixture = vim.uv.fs_realpath(fixture)
local sockets = dofile(repository .. '/test/lua/socket-directory.lua')(fixture)
workspace, other, state = fixture .. workspace_name, fixture .. '/other', fixture .. '/state'
vim.fn.writefile({ '# initial' }, workspace .. '/first #1.md')
vim.fn.writefile({ '# focused' }, workspace .. '/nested/second #2.md')
vim.fn.writefile({ '# fallback' }, workspace .. '/README.md')
local hosts, channels, tracked = {}, {}, {}
local function execute(args)
  local result = vim.system(args, { text = true, timeout = 10000 }):wait(11000)
  assert(result.code == 0, 'fixture command failed: ' .. (result.stderr or ''))
  return result.stdout
end
local function rpc(index, code, arguments)
  return vim.rpcrequest(channels[index], 'nvim_exec_lua', code, arguments or {})
end
local function keys(index, input)
  vim.rpcnotify(channels[index], 'nvim_input', input)
end
local function wait(predicate, message, timeout)
  assert(vim.wait(timeout or 8000, predicate, 20), message)
end
local function list()
  local servers = vim.json.decode(execute({ binary, 'list', '--state-dir', state })).servers
  for _, server in ipairs(servers) do
    tracked[server.pid] = true
  end
  return servers
end
local function alive(pid)
  return vim.system({ 'kill', '-0', tostring(pid) }):wait(1000).code == 0
end
local init = fixture .. '/init.lua'
vim.fn.writefile({
  'vim.opt.rtp:prepend(' .. vim.inspect(repository) .. ')',
  'browser_urls = {}; picker = nil',
  'vim.ui.open = function(url) table.insert(browser_urls,url); return {} end',
  'vim.ui.select = function(items, options, callback)',
  '  local previous = vim.api.nvim_get_current_win()',
  "  local buffer = vim.api.nvim_create_buf(false,true); vim.bo[buffer].buftype = 'nofile'",
  '  local labels = {}; for _, item in ipairs(items) do labels[#labels+1] = options.format_item(item) end',
  '  vim.api.nvim_buf_set_lines(buffer,0,-1,false,labels)',
  "  local window = vim.api.nvim_open_win(buffer,true,{ relative='editor',row=1,col=1,width=60,height=#items,style='minimal' })",
  '  picker = { items = items, window = window }',
  '  local function select(cancel)',
  '    local selected = not cancel and items[vim.api.nvim_win_get_cursor(window)[1]] or nil',
  '    vim.api.nvim_win_close(window,true); vim.api.nvim_set_current_win(previous); picker = nil; callback(selected)',
  '  end',
  "  vim.keymap.set('n','<CR>',function() select(false) end,{buffer=buffer})",
  "  vim.keymap.set('n','<Esc>',function() select(true) end,{buffer=buffer})",
  'end',
  "local media = require 'media-glance'",
  'media.setup { binary = ' .. vim.inspect(binary) .. ', state_dir = ' .. vim.inspect(state) .. ' }',
  "vim.keymap.set('n','<BS>wvmo',media.open)",
  "vim.keymap.set('n','<BS>wvml',media.list)",
  "vim.keymap.set('n','<BS>wvmx',media.close)",
}, init)
local function start()
  local index = #hosts + 1
  local socket = sockets .. '/' .. index .. '.sock'
  local stderr = {}
  local job = vim.fn.jobstart(
    { vim.v.progpath, '--headless', '-u', init, '-i', 'NONE', '--listen', socket, workspace .. '/first #1.md' },
    {
      cwd = workspace,
      on_stderr = function(_, lines)
        for _, line in ipairs(lines) do
          if line ~= '' then
            stderr[#stderr + 1] = line
          end
        end
      end,
    }
  )
  assert(job > 0, 'isolated Neovim failed to launch')
  hosts[index] = { job = job, pid = vim.fn.jobpid(job), stderr = stderr }
  wait(function()
    return vim.uv.fs_stat(socket) ~= nil
  end, 'Neovim socket unavailable')
  channels[index] = vim.fn.sockconnect('pipe', socket, { rpc = true })
  assert(channels[index] > 0, 'RPC socket refused')
  assert(rpc(index, [[return vim.fn.exists(':MediaGlanceInstall') == 2]]), 'public installer command missing')
  return index
end
-- @scenario specs/behaviours/editor-commands.feature: Picker rows show root, owner process, session label and port
local function expect_picker_labels(index)
  local contents = rpc(
    index,
    [[
    local buffer = vim.api.nvim_win_get_buf(picker.window)
    return { items = picker.items, labels = vim.api.nvim_buf_get_lines(buffer,0,-1,false) }
  ]]
  )
  assert(#contents.items == 2 and #contents.labels == 2, 'picker omitted a running server')
  assert(#workspace > 60, 'fixture workspace must exercise a long path')
  for row, server in ipairs(contents.items) do
    local marker = server.ownerPid == hosts[index].pid and ' [this session]' or ''
    local expected = ('%s | owner %d%s | :%d'):format(server.root, server.ownerPid, marker, server.port)
    assert(contents.labels[row] == expected, 'real picker did not preserve workspace/owner with a trailing colon port')
  end
end
local function run()
  local one, two = start(), start()
  rpc(one, [[vim.cmd('lcd ' .. vim.fn.fnameescape(...))]], { other })
  keys(one, '<BS>wvmo')
  keys(two, '<BS>wvmo')
  wait(function()
    return #list() == 2
  end, 'multiple sessions did not start independent servers')
  wait(function()
    return #rpc(one, 'return browser_urls') == 1 and #rpc(two, 'return browser_urls') == 1
  end, 'ready servers did not open the focused file')
  local servers = list()
  assert(servers[1].root == workspace and servers[2].root == workspace, 'local cwd changed global workspace root')
  assert(servers[1].port ~= servers[2].port, 'multiple sessions reused one port')
  local first_url = rpc(one, 'return browser_urls[1]')
  assert(first_url:find('file=first%20%231.md', 1, true), 'initial focus was lost')
  assert(execute({ 'curl', '--fail', '--silent', first_url }):find 'html', 'ready URL is unavailable')
  rpc(one, 'vim.cmd.edit(vim.fn.fnameescape(...))', { workspace .. '/nested/second #2.md' })
  keys(one, '<BS>wvmo')
  wait(function()
    return #rpc(one, 'return browser_urls') == 2
  end, 'focused reopen did not reuse server')
  local focused_url = rpc(one, 'return browser_urls[2]')
  assert(focused_url:find('file=nested%2Fsecond%20%232.md', 1, true), 'reopen retained initial file')
  assert(focused_url:gsub('%?.*$', '') == first_url:gsub('%?.*$', ''), 'reopen changed instance')
  rpc(one, 'vim.api.nvim_set_current_dir(...)', { other })
  keys(one, '<BS>wvmo')
  wait(function()
    return #rpc(one, 'return browser_urls') == 3
  end, 'immutable-root reopen did not open')
  assert(rpc(one, 'return browser_urls[3]') == focused_url, 'cwd change replaced existing root')
  keys(one, '<BS>wvml')
  wait(function()
    return rpc(one, 'return picker ~= nil')
  end, 'list key did not open picker')
  expect_picker_labels(one)
  -- @scenario specs/behaviours/editor-commands.feature: The picker opens the file that was focused before it opened
  keys(one, '<CR>')
  wait(function()
    return #rpc(one, 'return browser_urls') == 4
  end, 'list Enter did not open')
  assert(rpc(one, 'return browser_urls[4]') == focused_url, 'picker buffer replaced focused file')
  keys(one, '<BS>wvmx')
  wait(function()
    return rpc(one, 'return picker ~= nil')
  end, 'close key did not open picker')
  expect_picker_labels(one)
  -- @scenario specs/behaviours/editor-commands.feature: Escape cancels a server picker without acting
  keys(one, '<Esc>')
  wait(function()
    return rpc(one, 'return picker == nil')
  end, 'Escape did not cancel')
  assert(#list() == 2, 'Escape stopped a server')
  keys(one, '<BS>wvmx')
  wait(function()
    return rpc(one, 'return picker ~= nil')
  end, 'close picker did not reopen')
  expect_picker_labels(one)
  keys(one, 'j<CR>')
  wait(function()
    return #list() == 1
  end, 'Enter did not stop selected foreign server')
  assert(list()[1].ownerPid == hosts[one].pid, 'selected close stopped own server')
  keys(two, ':MediaGlanceOpen<CR>')
  wait(function()
    return #list() == 2
  end, 'stopped owner could not restart via public command')
  execute({ 'kill', '-STOP', tostring(hosts[two].pid) })
  local deadline = vim.uv.hrtime() + 16000000000
  wait(function()
    assert(#list() == 2, 'suspended owner lost server')
    return vim.uv.hrtime() >= deadline
  end, 'suspended owner observation timed out', 17000)
  execute({ 'kill', '-CONT', tostring(hosts[two].pid) })
  keys(one, ':qa!<CR>')
  wait(function()
    return not alive(hosts[one].pid) and #list() == 1
  end, 'Neovim exit left owned server')
  execute({ 'kill', '-KILL', tostring(hosts[two].pid) })
  wait(function()
    return #list() == 0
  end, 'crashed owner left orphan server')
  print 'media-glance real Neovim integration: OK'
end
do
  vim.opt.rtp:prepend(repository)
  local installer = require 'media-glance.install'
  local directory = vim.fn.tempname() .. '-install-integration'
  local originals = {
    system = vim.system,
    uname = vim.uv.os_uname,
    executable = vim.fn.executable,
    mkdir = vim.fn.mkdir,
    chmod = vim.uv.fs_chmod,
    rename = vim.uv.fs_rename,
    delete = vim.fn.delete,
  }
  local failure_stage, commands, hash_command = nil, {}, 'shasum'
  local hash = string.rep('a', 64)
  local platform = { sysname = 'Darwin', machine = 'arm64' }
  vim.uv.os_uname = function()
    return platform
  end
  vim.fn.executable = function(name)
    if name == 'curl' then
      return failure_stage == 'no-curl' and 0 or 1
    end
    if name == 'shasum' or name == 'sha256sum' then
      return name == hash_command and 1 or 0
    end
    return originals.executable(name)
  end
  vim.fn.mkdir = function(...)
    if failure_stage == 'mkdir' then
      error 'mkdir failure'
    end
    return originals.mkdir(...)
  end
  vim.uv.fs_chmod = function(...)
    if failure_stage == 'chmod' then
      return nil, 'chmod failure'
    end
    return originals.chmod(...)
  end
  vim.uv.fs_rename = function(...)
    if failure_stage == 'rename' then
      return nil, 'rename failure'
    end
    return originals.rename(...)
  end
  vim.fn.delete = function(path, flags)
    local result = originals.delete(path, flags)
    return failure_stage == 'cleanup' and path:match 'install.lock$' and -1 or result
  end
  vim.system = function(args, options)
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
        vim.fn.writefile({ failure_stage == 'checksum-shape' and 'invalid' or hash .. '  ' .. name }, destination)
      else
        vim.fn.writefile({ 'synthetic binary' }, destination)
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
  end
  local function run()
    local path, failure = installer.install 'relative'
    assert(not path and failure:find 'absolute', 'relative cache accepted')
    platform = { sysname = 'Windows', machine = 'x86_64' }
    path, failure = installer.install(directory)
    assert(not path and failure:find 'unsupported', 'Windows accepted')
    platform = { sysname = 'Darwin', machine = 'arm64' }
    path, failure = installer.install(directory)
    assert(
      path == directory .. '/v0.6.0/media-glance' and not failure,
      'matching release did not install into its versioned cache: ' .. tostring(failure)
    )
    originals.delete(path)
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
      path, failure = installer.install(directory)
      assert(not path and type(failure) == 'string', 'installer accepted failure: ' .. stage)
      assert(not vim.uv.fs_stat(directory .. '/v0.6.0/install.lock'), 'failed install left lock: ' .. stage)
      if stage ~= 'cleanup' then
        assert(not vim.uv.fs_stat(directory .. '/v0.6.0/media-glance'), 'failed install published binary: ' .. stage)
      else
        originals.delete(directory .. '/v0.6.0/media-glance')
      end
    end
    failure_stage, hash_command = nil, 'shasum'
    assert(vim.uv.fs_mkdir(directory .. '/v0.6.0/install.lock', 448))
    path, failure = installer.install(directory)
    assert(not path and failure:find 'locked', 'concurrent install bypassed lock')
    originals.delete(directory .. '/v0.6.0/install.lock', 'rf')
    path, failure = installer.install(directory)
    assert(path == directory .. '/v0.6.0/media-glance' and not failure, 'valid release was not installed')
    assert(vim.fn.executable(path) == 1, 'installed binary is not executable')
    platform = { sysname = 'Linux', machine = 'aarch64' }
    hash_command = 'sha256sum'
    path, failure = installer.install(directory)
    assert(path and not failure, 'Linux SHA256SUM path failed')
    assert(commands[#commands][2] == 'version', 'binary was not version checked')
    print 'media-glance installer scenarios: OK'
  end
  local ok, failure = xpcall(run, debug.traceback)
  vim.system, vim.uv.os_uname, vim.fn.executable, vim.fn.mkdir =
    originals.system, originals.uname, originals.executable, originals.mkdir
  vim.uv.fs_chmod, vim.uv.fs_rename, vim.fn.delete = originals.chmod, originals.rename, originals.delete
  originals.delete(directory, 'rf')
  assert(ok, failure)
end
local ok, failure = xpcall(run, debug.traceback)
local cleanup_failures = {}
local function cleanup_step(callback)
  local done, detail = pcall(callback)
  if not done then
    cleanup_failures[#cleanup_failures + 1] = tostring(detail)
  end
end
for _, host in ipairs(hosts) do
  cleanup_step(function()
    if alive(host.pid) then
      execute({ 'kill', '-CONT', tostring(host.pid) })
      vim.fn.jobstop(host.job)
    end
    vim.fn.jobwait({ host.job }, 5000)
    assert(not alive(host.pid), 'fixture left Neovim alive')
  end)
end
for _, channel in ipairs(channels) do
  cleanup_step(function()
    if vim.api.nvim_get_chan_info(channel).id then
      vim.fn.chanclose(channel)
    end
  end)
end
cleanup_step(function()
  for _, server in ipairs(list()) do
    execute({ binary, 'stop', '--state-dir', state, '--instance', server.instance })
  end
  for pid in pairs(tracked) do
    wait(function()
      return not alive(pid)
    end, 'fixture left viewer alive')
  end
end)
cleanup_step(function()
  if sockets ~= fixture then
    vim.fn.delete(sockets, 'rf')
  end
  assert(vim.fn.delete(fixture, 'rf') == 0 and not vim.uv.fs_stat(fixture), 'fixture removal failed')
end)
-- The behaviour scenarios run after the fixture above is removed, each in its own child Neovim processes.
local behaviour_ok, behaviour_failure = xpcall(dofile, debug.traceback, 'test/lua/behaviour-integration.lua')
assert(behaviour_ok, behaviour_failure)
assert(#cleanup_failures == 0, table.concat(cleanup_failures, '\n'))
assert(ok, failure)
