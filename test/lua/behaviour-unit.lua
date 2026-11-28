-- Behaviour scenarios for the editor commands, the installer and the server lifecycle, proved in memory. Every host call the plugin makes is
-- stubbed through memory-host.lua, and each scenario has one test whose @scenario line names it.
local memory = dofile 'test/lua/memory-host.lua'

local COMMANDS =
  { 'MediaGlanceOpen', 'MediaGlanceList', 'MediaGlanceClose', 'MediaGlanceCopy', 'MediaCopy', 'MediaGlanceInstall' }
local ROOT = '/memory/behaviour-workspace'
local REPO = '/memory/behaviour-repo'
local CACHE = '/memory/cache-behaviour'
local ASSET = 'media-glance_v0.6.0_darwin_arm64'
local DIGEST = string.rep('a', 64)
local INFO = vim.log.levels.INFO
local ERROR = vim.log.levels.ERROR
local INSTANCE = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
local OTHER = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
local THIRD = 'cccccccc-cccc-cccc-cccc-cccccccccccc'

local host, world
local OWNER_PID = 4242

local function expect(value, message)
  assert(value, message)
end

local function expect_notice(text, level)
  local notice = world.notices[#world.notices]
  expect(notice and notice.message == text, 'expected notice "' .. text .. '" but got ' .. vim.inspect(notice))
  expect((notice.level or INFO) == (level or INFO), 'notice has the wrong level: ' .. vim.inspect(notice))
end

local function expect_notice_starts(prefix, level)
  local notice = world.notices[#world.notices]
  expect(
    notice and notice.message:sub(1, #prefix) == prefix,
    'expected a notice starting "' .. prefix .. '" but got ' .. vim.inspect(notice)
  )
  expect((notice.level or INFO) == (level or INFO), 'notice has the wrong level: ' .. vim.inspect(notice))
end

local function server(port, instance, root, owner)
  return {
    type = 'ready',
    version = 1,
    instance = instance or INSTANCE,
    root = root or ROOT,
    port = port or 57300,
    url = ('http://127.0.0.1:%d/v/%s/'):format(port or 57300, string.rep('a', 64)),
    ownerPid = owner or OWNER_PID,
    pid = 12345,
  }
end

local function default_respond(args)
  if args[2] == 'list' then
    return { code = 0, stdout = vim.json.encode({ type = 'list', version = 1, servers = world.servers }), stderr = '' }
  end
  if args[2] == 'stop' then
    return { code = 0, stdout = vim.json.encode({ type = 'stopped', version = 1, instance = args[6] }), stderr = '' }
  end
  error('unexpected system command: ' .. vim.inspect(args))
end

-- A fresh in-memory host, fresh plugin modules, and stubs that record every call the plugin makes.
local function start(servers)
  host = memory.new()
  host:make_dirs(ROOT .. '/nested')
  host:write_lines(ROOT .. '/README.md', { '# readme' })
  host:write_lines(ROOT .. '/nested/notes.md', { '# notes' })
  host.executables['/bin/sh'] = true
  host:install()
  host.cwd = ROOT
  package.loaded['media-glance'] = nil
  package.loaded['media-glance.install'] = nil
  world = {
    servers = servers or {},
    respond = default_respond,
    calls = {},
    jobs = {},
    next_job = 100,
    sent = {},
    closed = {},
    waits = {},
    notices = {},
    browsers = {},
    timers = {},
    checks = {},
  }
  host:override('vim.system', function(args, options, callback)
    options = options or {}
    world.calls[#world.calls + 1] = { args = args, options = options }
    local result = world.respond(args, options)
    if callback then
      callback(result)
    end
    return {
      wait = function()
        return result
      end,
    }
  end)
  host:override('vim.notify', function(message, level)
    world.notices[#world.notices + 1] = { message = message, level = level }
  end)
  host:override('vim.ui.select', function(items, options, callback)
    world.picker = { items = items, options = options }
    if world.before_pick then
      world.before_pick()
    end
    callback(world.pick and world.pick(items) or nil)
  end)
  host:override('vim.ui.open', function(url)
    world.browsers[#world.browsers + 1] = url
    if world.open_raises then
      error(world.open_raises, 0)
    end
    if world.open_failure then
      return nil, world.open_failure
    end
    return {}
  end)
  host:override('vim.defer_fn', function(callback, timeout)
    world.timers[#world.timers + 1] = { callback = callback, timeout = timeout }
  end)
  host:override('vim.fn.jobstart', function(args, options)
    if world.jobstart_error then
      error(world.jobstart_error, 0)
    end
    world.next_job = world.next_job + 1
    world.jobs[world.next_job] = { args = args, options = options }
    return world.next_job
  end)
  host:override('vim.fn.chansend', function(job, value)
    world.sent[#world.sent + 1] = { job, value }
    if world.send_error then
      error(world.send_error, 0)
    end
    return #value
  end)
  host:override('vim.fn.chanclose', function(job, stream)
    world.closed[#world.closed + 1] = { job, stream }
    if world.close_error then
      error(world.close_error, 0)
    end
    return 1
  end)
  host:override('vim.fn.jobwait', function(jobs, timeout)
    world.waits[#world.waits + 1] = { jobs = jobs, timeout = timeout }
    return { 0 }
  end)
  return world
end

local function setup_plugin(options)
  local media = require 'media-glance'
  media.setup(options or {})
  return media
end

local function ready(id, value)
  world.jobs[id].options.on_stdout(id, { vim.json.encode(value), '' })
  host:flush()
end

local function sent_stop(id)
  for _, item in ipairs(world.sent) do
    if item[1] == id and item[2] == 'stop\n' then
      return true
    end
  end
  return false
end

local function curl_calls()
  local found = {}
  for _, call in ipairs(world.calls) do
    if call.args[1] == 'curl' then
      found[#found + 1] = call
    end
  end
  return found
end

local function has_arg(args, value)
  for _, arg in ipairs(args) do
    if arg == value then
      return true
    end
  end
  return false
end

-- Simulates the release host: curl writes the requested file, the checksum tools print the digest of the file they are
-- given, and the downloaded binary answers its version probe. Each option changes one step of the release.
local function release(options)
  options = options or {}
  world.release = options
  host.platform = options.platform or { sysname = 'Darwin', machine = 'arm64' }
  host.executables.curl = options.curl ~= false
  host.executables.shasum = options.shasum ~= false
  host.executables.sha256sum = options.sha256sum == true
  local function note_check(name, file)
    local directory = file:match '^(.*)/install%.lock/[^/]+$'
    world.checks[#world.checks + 1] = {
      name = name,
      published = directory ~= nil and host:stat(directory .. '/media-glance') ~= nil,
    }
  end
  world.respond = function(args)
    if args[1] == 'curl' then
      if options.curl_hang then
        return { code = 28, stdout = '', stderr = 'Operation timed out' }
      end
      if options.curl_error then
        return { code = 22, stdout = '', stderr = options.curl_error }
      end
      local destination, url = args[#args - 1], args[#args]
      local name = url:match '([^/]+)$'
      if name:find '%.sha256$' then
        local asset = name:gsub('%.sha256$', '')
        host:write_lines(destination, options.checksum_lines or { (options.digest or DIGEST) .. '  ' .. asset })
      else
        host:write_lines(destination, { 'synthetic binary' })
      end
      return { code = 0, stdout = '', stderr = '' }
    end
    if args[1] == 'shasum' or args[1] == 'sha256sum' then
      local file = args[#args]
      note_check(args[1], file)
      if options.checksum_hang then
        return { code = 124, stdout = '', stderr = '' }
      end
      return { code = 0, stdout = (options.actual or options.digest or DIGEST) .. '  ' .. file, stderr = '' }
    end
    if args[2] == 'version' then
      note_check('version', args[1])
      if options.version_hang then
        return { code = 124, stdout = '', stderr = '' }
      end
      return {
        code = 0,
        stdout = options.version_json or vim.json.encode({ version = 'v0.6.0', protocol = 1 }),
        stderr = '',
      }
    end
    error('unexpected install command: ' .. vim.inspect(args))
  end
end

local function install_with(options)
  return setup_plugin(options or { cache_dir = CACHE }).install()
end

-- @scenario specs/behaviours/editor-commands.feature: Setup creates each user command
local function test_setup_creates_each_user_command()
  start()
  setup_plugin({ binary = '/bin/sh' })
  for _, name in ipairs(COMMANDS) do
    expect(vim.fn.exists(':' .. name) == 2, 'missing user command ' .. name)
  end
end

-- @scenario specs/behaviours/editor-commands.feature: Running setup again replaces the commands without an error
local function test_running_setup_again_replaces_the_commands()
  start()
  local media = setup_plugin({ binary = '/bin/sh' })
  local ok, failure = pcall(media.setup, { binary = '/bin/sh' })
  expect(ok, 'second setup raised: ' .. tostring(failure))
  expect(#world.notices == 0, 'second setup showed a notice')
  for _, name in ipairs(COMMANDS) do
    expect(vim.fn.exists(':' .. name) == 2, 'second setup lost user command ' .. name)
  end
end

-- @scenario specs/behaviours/editor-commands.feature: Setup creates no default key mappings
local function test_setup_creates_no_default_key_mappings()
  start()
  local before = vim.api.nvim_get_keymap 'n'
  setup_plugin({ binary = '/bin/sh' })
  expect(#vim.api.nvim_get_keymap 'n' == #before, 'setup created a normal mode key mapping')
end

-- @scenario specs/behaviours/editor-commands.feature: The picker prompt names the action and the Enter and Escape keys
local function test_picker_prompt_names_the_action()
  start({ server(57300) })
  local media = setup_plugin({ binary = '/bin/sh' })
  local prompts = {
    open = 'Open media server (Enter opens, Esc cancels)',
    copy = 'Copy media server URL (Enter copies, Esc cancels)',
    close = 'Close media server (Enter stops, Esc cancels)',
  }
  local actions = { open = media.list, copy = media.copy, close = media.close }
  for _, action in ipairs({ 'open', 'copy', 'close' }) do
    world.picker = nil
    actions[action]()
    host:flush()
    expect(
      world.picker and world.picker.options.prompt == prompts[action],
      'wrong prompt for the ' .. action .. ' picker'
    )
  end
end

-- @scenario specs/behaviours/editor-commands.feature: This session's server is listed first, then the others by port
local function test_this_session_server_first_then_by_port()
  local own = server(57302, OTHER)
  start({ server(57300, INSTANCE), server(57301, THIRD), own })
  local media = setup_plugin({ binary = '/bin/sh' })
  media.open()
  host:flush()
  ready(101, own)
  media.list()
  host:flush()
  local ports = {}
  for _, item in ipairs(world.picker.items) do
    ports[#ports + 1] = item.port
  end
  expect(table.concat(ports, ',') == '57302,57300,57301', 'picker order was ' .. table.concat(ports, ','))
end

-- @scenario specs/behaviours/editor-commands.feature: A list with no running server says so
local function test_list_with_no_running_server_says_so()
  start({})
  setup_plugin({ binary = '/bin/sh' }).list()
  host:flush()
  expect_notice('media-glance.nvim: no running servers.', INFO)
  expect(world.picker == nil and #world.browsers == 0, 'an empty list opened a picker or a browser')
end

-- @scenario specs/behaviours/editor-commands.feature: Closing a chosen server stops it and reports success
local function test_closing_a_chosen_server_reports_success()
  start({ server(57300) })
  local media = setup_plugin({ binary = '/bin/sh' })
  world.pick = function(items)
    return items[1]
  end
  media.close()
  host:flush()
  local stop = nil
  for _, call in ipairs(world.calls) do
    if call.args[2] == 'stop' then
      stop = call.args
    end
  end
  expect(stop and stop[6] == INSTANCE, 'the chosen instance was not stopped')
  expect_notice(('media-glance.nvim stopped: %s (port %d)'):format(ROOT, 57300), INFO)
end

-- @scenario specs/behaviours/editor-commands.feature: Escape cancels a Telescope server picker in insert and normal mode
local function test_telescope_escape_cancels_in_both_modes()
  start({ server(57300) })
  local closed = {}
  package.loaded['telescope.actions'] = {
    close = function(buffer)
      closed[#closed + 1] = buffer
    end,
  }
  world.before_pick = function()
    vim.bo.filetype = 'TelescopePrompt'
  end
  local media = setup_plugin({ binary = '/bin/sh' })
  media.list()
  host:flush()
  local buffer = vim.api.nvim_get_current_buf()
  for _, mode in ipairs({ 'i', 'n' }) do
    local mapping = vim.fn.maparg('<Esc>', mode, false, true)
    expect(type(mapping.callback) == 'function', 'no Escape mapping in ' .. mode .. ' mode')
    mapping.callback()
    expect(closed[#closed] == buffer, 'Escape in ' .. mode .. ' mode closed another buffer')
  end
  expect(#closed == 2, 'Escape did not close the picker in both modes')
  for _, call in ipairs(world.calls) do
    expect(call.args[2] == 'list', 'Escape acted on a server')
  end
  pcall(vim.keymap.del, 'i', '<Esc>', { buffer = buffer })
  pcall(vim.keymap.del, 'n', '<Esc>', { buffer = buffer })
end

-- @scenario specs/behaviours/editor-commands.feature: Filtering the server list depends on the picker provider
local function test_picker_hands_every_labelled_server_to_the_provider()
  start({ server(57300), server(57301, OTHER, REPO) })
  setup_plugin({ binary = '/bin/sh' }).list()
  host:flush()
  expect(#world.picker.items == 2, 'the provider did not receive every running server')
  local labels = {}
  for _, item in ipairs(world.picker.items) do
    labels[#labels + 1] = world.picker.options.format_item(item)
  end
  local joined = table.concat(labels, '\n')
  expect(joined:find(ROOT .. ' | owner ', 1, true) and joined:find(':57300', 1, true), 'row lacks root or port')
  expect(joined:find(REPO .. ' | owner ', 1, true) and joined:find(':57301', 1, true), 'row lacks root or port')
end

-- @scenario specs/behaviours/editor-commands.feature: The root callback chooses the workspace the server serves
local function test_root_callback_chooses_the_workspace()
  start()
  local chosen = '/memory/chosen-workspace'
  host:make_dirs(chosen)
  setup_plugin({
    binary = '/bin/sh',
    root = function()
      return chosen
    end,
  }).open()
  host:flush()
  expect(world.jobs[101].args[4] == chosen, 'the server did not serve the callback directory')
end

-- @scenario specs/behaviours/editor-commands.feature: Without a root callback the global working directory is served
local function test_default_root_is_global_cwd_not_repo_top()
  start()
  host:make_dirs(REPO .. '/.git')
  host:make_dirs(REPO .. '/sub')
  host.cwd = REPO .. '/sub'
  setup_plugin({ binary = '/bin/sh' }).open()
  host:flush()
  expect(world.jobs[101].args[4] == REPO .. '/sub', 'the server did not serve the global working directory')
end

-- @scenario specs/behaviours/editor-commands.feature: Reopening an owned server does not call the root callback again
local function test_reopen_does_not_call_root_callback()
  start()
  local calls = 0
  local media = setup_plugin({
    binary = '/bin/sh',
    root = function()
      calls = calls + 1
      return ROOT
    end,
  })
  media.open()
  host:flush()
  ready(101, server(57300))
  media.open()
  host:flush()
  expect(calls == 1, 'the root callback ran again on reopen')
  expect(#world.browsers == 2 and world.next_job == 101, 'reopen did not reuse the owned server')
end

-- @scenario specs/behaviours/editor-commands.feature: The registry defaults to the state folder for media-glance
local function test_registry_defaults_to_state_folder()
  start()
  setup_plugin({ binary = '/bin/sh' }).open()
  host:flush()
  expect(world.jobs[101].args[8] == '/memory/state/media-glance', 'registry did not default to the state folder')
end

-- @scenario specs/behaviours/editor-commands.feature: Sessions find each other's servers only through a shared state directory
local function test_sessions_share_servers_only_through_state_directory()
  start()
  world.respond = function(args)
    local servers = args[4] == '/memory/state-a' and { server(57300) } or {}
    return { code = 0, stdout = vim.json.encode({ type = 'list', version = 1, servers = servers }), stderr = '' }
  end
  local first = setup_plugin({ binary = '/bin/sh', state_dir = '/memory/state-a' })
  first.list()
  host:flush()
  expect(world.picker and #world.picker.items == 1, 'the first session did not list its own server')
  package.loaded['media-glance'] = nil
  local second = setup_plugin({ binary = '/bin/sh', state_dir = '/memory/state-b' })
  second.list()
  host:flush()
  expect_notice('media-glance.nvim: no running servers.', INFO)
end

-- @scenario specs/behaviours/editor-commands.feature: Installed binaries go to a versioned folder in the cache folder
local function test_installed_binary_goes_to_versioned_cache()
  start()
  release({})
  local path, failure = setup_plugin({}).install()
  expect(
    path == '/memory/cache/media-glance/v0.6.0/media-glance' and failure == nil,
    'wrong install path: ' .. tostring(path)
  )
  expect(host:stat(path) ~= nil, 'the binary was not placed in the cache')
end

-- @scenario specs/behaviours/editor-commands.feature: Open refuses a binary that is missing or not executable
local function test_open_refuses_missing_or_non_executable_binary()
  local rows = {
    { binary = nil },
    { binary = '/memory/not-executable' },
  }
  for _, row in ipairs(rows) do
    start()
    if row.binary then
      host:write_lines(row.binary, { '#!/bin/sh' })
    end
    setup_plugin({ binary = row.binary }).open()
    host:flush()
    expect_notice_starts('media-glance.nvim: binary is unavailable', ERROR)
    local message = world.notices[#world.notices].message
    expect(
      message:find('MediaGlanceInstall', 1, true) and message:find('binary', 1, true),
      'notice omits the install command or the binary option'
    )
    expect(world.next_job == 100 and #world.browsers == 0, 'a server started without a binary')
  end
end

-- @scenario specs/behaviours/editor-commands.feature: The binary option replaces the cached executable
local function test_binary_option_replaces_cached_executable()
  start()
  setup_plugin({ binary = '/bin/sh' }).open()
  host:flush()
  expect(world.jobs[101].args[1] == '/bin/sh', 'the binary option was not started as the server')
end

-- @scenario specs/behaviours/editor-commands.feature: Installing fills the cache folder even when a binary option is set
local function test_install_fills_cache_even_with_binary_option()
  start()
  release({})
  local media = setup_plugin({ binary = '/bin/sh' })
  local path, failure = media.install()
  expect(path == '/memory/cache/media-glance/v0.6.0/media-glance' and failure == nil, 'install did not fill the cache')
  media.open()
  host:flush()
  expect(world.jobs[101].args[1] == '/bin/sh', 'the binary option path changed')
end

-- @scenario specs/behaviours/editor-commands.feature: A second setup call replaces every earlier option
local function test_second_setup_replaces_every_earlier_option()
  start()
  local media = setup_plugin({ binary = '/bin/sh', state_dir = '/memory/state-custom' })
  media.setup({ binary = '/bin/sh' })
  media.open()
  host:flush()
  expect(world.jobs[101].args[8] == '/memory/state/media-glance', 'the earlier state directory survived setup')
end

-- @scenario specs/behaviours/editor-commands.feature: A port option has no effect and servers use ports 57300 to 57399
local function test_port_option_has_no_effect()
  start()
  setup_plugin({ binary = '/bin/sh', port = 4321 }).open()
  host:flush()
  for _, arg in ipairs(world.jobs[101].args) do
    expect(arg ~= '4321' and arg ~= '--port', 'the port option reached the server command')
  end
end

-- @scenario specs/behaviours/editor-commands.feature: No environment variable changes the port, root or registry
local function test_no_environment_variable_changes_the_server()
  start()
  vim.env.MEDIA_GLANCE_PORT = '4321'
  vim.env.MEDIA_GLANCE_ROOT = REPO
  vim.env.MEDIA_GLANCE_STATE_DIR = REPO .. '/state'
  local ok, failure = pcall(function()
    setup_plugin({ binary = '/bin/sh' }).open()
    host:flush()
    local job = world.jobs[101]
    expect(job.args[4] == ROOT, 'an environment variable changed the root')
    expect(job.args[8] == '/memory/state/media-glance', 'an environment variable changed the registry')
    expect(job.options.env == nil, 'the server was started with a custom environment')
    for _, arg in ipairs(job.args) do
      expect(arg ~= '4321', 'an environment variable changed the port')
    end
  end)
  vim.env.MEDIA_GLANCE_PORT = nil
  vim.env.MEDIA_GLANCE_ROOT = nil
  vim.env.MEDIA_GLANCE_STATE_DIR = nil
  expect(ok, failure)
end

-- @scenario specs/behaviours/editor-commands.feature: An operation that does not answer in time is abandoned
local function test_operations_that_do_not_answer_are_abandoned()
  start()
  local media = setup_plugin({ binary = '/bin/sh' })
  media.open()
  host:flush()
  expect(world.timers[1].timeout == 30000, 'the readiness wait is not 30 seconds')
  world.timers[1].callback()
  host:flush()
  expect(sent_stop(101), 'an unanswered readiness wait was not shut down')
  expect(#world.browsers == 0, 'an unanswered readiness wait opened a browser')

  start({ server(57300) })
  world.respond = function(args, options)
    if args[2] == 'list' then
      expect(options.timeout == 10000, 'the list subprocess is not bounded to 10 seconds')
      return { code = 124, stdout = '', stderr = '' }
    end
    error('unexpected system command: ' .. vim.inspect(args))
  end
  setup_plugin({ binary = '/bin/sh' }).list()
  host:flush()
  expect(world.picker == nil, 'an abandoned list opened a picker')
  expect_notice_starts('media-glance.nvim: could not list servers', ERROR)

  start({ server(57300) })
  world.respond = function(args, options)
    if args[2] == 'list' then
      return { code = 0, stdout = vim.json.encode({ type = 'list', version = 1, servers = world.servers }), stderr = '' }
    end
    expect(options.timeout == 10000, 'the stop subprocess is not bounded to 10 seconds')
    return { code = 124, stdout = '', stderr = '' }
  end
  setup_plugin({ binary = '/bin/sh' })
  world.pick = function(items)
    return items[1]
  end
  require('media-glance').close()
  host:flush()
  expect_notice_starts('media-glance.nvim: could not stop server', ERROR)
end

-- @scenario specs/behaviours/editor-commands.feature: A failing root callback is reported and no server starts
local function test_failing_root_callback_is_reported()
  start()
  setup_plugin({
    binary = '/bin/sh',
    root = function()
      error 'callback broke'
    end,
  }).open()
  host:flush()
  expect_notice('media-glance.nvim: workspace root callback failed.', ERROR)
  expect(world.next_job == 100, 'a server started after the callback failed')
end

-- @scenario specs/behaviours/editor-commands.feature: A workspace root that is missing is reported as unavailable
local function test_missing_workspace_root_is_unavailable()
  start()
  setup_plugin({
    binary = '/bin/sh',
    root = function()
      return ROOT .. '/missing'
    end,
  }).open()
  host:flush()
  expect_notice('media-glance.nvim: workspace root is unavailable.', ERROR)
  expect(world.next_job == 100, 'a server started for a missing root')
end

-- @scenario specs/behaviours/editor-commands.feature: A server that cannot be launched is reported
local function test_server_that_cannot_be_launched_is_reported()
  start()
  world.jobstart_error = 'cannot execute'
  setup_plugin({ binary = '/bin/sh' }).open()
  host:flush()
  expect_notice('media-glance.nvim: could not start the cached server.', ERROR)
  expect(world.next_job == 100, 'a job id was recorded for a server that did not start')
end

-- @scenario specs/behaviours/editor-commands.feature: A server not ready within 30 seconds is reported and shut down
local function test_server_not_ready_in_30_seconds_is_shut_down()
  start()
  setup_plugin({ binary = '/bin/sh' }).open()
  host:flush()
  world.timers[1].callback()
  host:flush()
  expect_notice('media-glance.nvim: server was not ready within 30 seconds.', ERROR)
  expect(sent_stop(101), 'the unready server was not shut down')
end

-- @scenario specs/behaviours/editor-commands.feature: A server ready for another workspace or owner is shut down
local function test_server_ready_for_another_owner_is_shut_down()
  for _, wrong in ipairs({ server(57300, INSTANCE, REPO), server(57300, INSTANCE, ROOT, 99999) }) do
    start()
    setup_plugin({ binary = '/bin/sh' }).open()
    host:flush()
    ready(101, wrong)
    expect_notice('media-glance.nvim: server readiness has a different workspace or owner.', ERROR)
    expect(sent_stop(101), 'the mismatched server was not shut down')
    expect(#world.browsers == 0, 'a mismatched server opened a browser')
  end
end

-- @scenario specs/behaviours/editor-commands.feature: An unexpected server exit is reported with its own error text
local function test_unexpected_exit_reports_own_error_text()
  local rows = {
    { stderr = { 'bind failed' }, notice = 'media-glance.nvim: server exited: bind failed' },
    { stderr = nil, notice = 'media-glance.nvim: server exited: status 3' },
  }
  for _, row in ipairs(rows) do
    start()
    setup_plugin({ binary = '/bin/sh' }).open()
    host:flush()
    local job = world.jobs[101].options
    if row.stderr then
      job.on_stderr(101, row.stderr)
    end
    job.on_exit(101, 3)
    host:flush()
    expect_notice(row.notice, ERROR)
  end
end

-- @scenario specs/behaviours/editor-commands.feature: A browser that cannot open is reported with the reason
local function test_browser_failure_is_reported_with_reason()
  start()
  world.open_failure = 'no handler found'
  setup_plugin({ binary = '/bin/sh' }).open()
  host:flush()
  ready(101, server(57300))
  local found = false
  for _, notice in ipairs(world.notices) do
    found = found
      or (notice.message == 'media-glance.nvim: could not open browser: no handler found' and notice.level == ERROR)
  end
  expect(found, 'the browser failure was not reported with its reason')
end

-- @scenario specs/behaviours/editor-commands.feature: A browser that cannot open is reported with the reason
local function test_browser_spawn_failure_is_reported_with_reason()
  start()
  world.open_raises = 'vim/_core/system:326: ENOENT: no such file or directory'
  setup_plugin({ binary = '/bin/sh' }).open()
  host:flush()
  ready(101, server(57300))
  local expected = 'media-glance.nvim: could not open browser: ' .. world.open_raises
  local found = false
  for _, notice in ipairs(world.notices) do
    found = found or (notice.message == expected and notice.level == ERROR)
  end
  expect(found, 'the browser spawn failure was not reported with its reason')
end

-- @scenario specs/behaviours/editor-commands.feature: A failed or invalid server list is reported
local function test_failed_or_invalid_server_list_is_reported()
  local rows = {
    {
      code = 1,
      stdout = '',
      stderr = 'registry unreadable',
      notice = 'media-glance.nvim: could not list servers: registry unreadable',
    },
    {
      code = 0,
      stdout = vim.json.encode({ type = 'list', version = 1, servers = { { type = 'ready', version = 2 } } }),
      stderr = '',
      notice = 'media-glance.nvim: server list contained an invalid record.',
    },
  }
  for _, row in ipairs(rows) do
    start()
    world.respond = function()
      return { code = row.code, stdout = row.stdout, stderr = row.stderr }
    end
    setup_plugin({ binary = '/bin/sh' }).list()
    host:flush()
    expect_notice(row.notice, ERROR)
    expect(world.picker == nil, 'a failed list reached a picker')
  end
end

-- @scenario specs/behaviours/editor-commands.feature: A failed stop is reported with its reason
local function test_failed_stop_is_reported_with_reason()
  start({ server(57300) })
  world.respond = function(args)
    if args[2] == 'list' then
      return { code = 0, stdout = vim.json.encode({ type = 'list', version = 1, servers = world.servers }), stderr = '' }
    end
    return { code = 1, stdout = '', stderr = 'media viewer: refusing to stop unverified server' }
  end
  setup_plugin({ binary = '/bin/sh' })
  world.pick = function(items)
    return items[1]
  end
  require('media-glance').close()
  host:flush()
  expect_notice('media-glance.nvim: could not stop server: media viewer: refusing to stop unverified server', ERROR)
end

-- @scenario specs/behaviours/editor-commands.feature: The ownership pipe failure is reported only when both pipe steps fail
local function test_pipe_failure_reported_only_when_both_steps_fail()
  start()
  local media = setup_plugin({ binary = '/bin/sh' })
  media.open()
  host:flush()
  world.close_error = 'close failed'
  media.shutdown()
  host:flush()
  expect(#world.notices == 0, 'a failed close alone showed a notice')

  start()
  media = setup_plugin({ binary = '/bin/sh' })
  media.open()
  host:flush()
  world.send_error = 'send failed'
  world.close_error = 'close failed'
  media.shutdown()
  host:flush()
  expect_notice_starts('media-glance.nvim: could not close ownership pipe', ERROR)
end

-- @scenario specs/behaviours/installer.feature: Install fetches the v0.6.0 release for each supported platform
local function test_install_fetches_release_for_each_platform()
  local rows = {
    { platform = { sysname = 'Linux', machine = 'x86_64' }, asset = 'media-glance_v0.6.0_linux_amd64' },
    { platform = { sysname = 'Linux', machine = 'aarch64' }, asset = 'media-glance_v0.6.0_linux_arm64' },
    { platform = { sysname = 'Darwin', machine = 'arm64' }, asset = 'media-glance_v0.6.0_darwin_arm64' },
    { platform = { sysname = 'Darwin', machine = 'x86_64' }, asset = 'media-glance_v0.6.0_darwin_amd64' },
  }
  for _, row in ipairs(rows) do
    start()
    release({ platform = row.platform, digest = DIGEST })
    local path, failure = install_with()
    expect(path and not failure, 'install failed for ' .. row.asset .. ': ' .. tostring(failure))
    local url = 'https://github.com/wahidyankf/media-glance/releases/download/v0.6.0/' .. row.asset
    expect(curl_calls()[1].args[#curl_calls()[1].args] == url, 'wrong release asset for ' .. row.asset)
  end
end

-- @scenario specs/behaviours/installer.feature: Install downloads over HTTPS only with TLS 1.2 or later
local function test_install_downloads_over_https_with_tls_1_2()
  start()
  release({})
  install_with()
  local calls = curl_calls()
  expect(#calls == 2, 'expected the binary and its checksum to be requested')
  for _, call in ipairs(calls) do
    local args = call.args
    expect(has_arg(args, '--proto') and has_arg(args, '=https'), 'download permits a protocol other than HTTPS')
    expect(has_arg(args, '--proto-redir') and has_arg(args, '--tlsv1.2'), 'redirects or TLS 1.2 are not enforced')
    expect(args[#args]:sub(1, 8) == 'https://', 'a request does not use HTTPS')
  end
end

-- @scenario specs/behaviours/installer.feature: Install fetches the binary and its checksum file from the release
local function test_install_fetches_binary_and_checksum()
  start()
  release({})
  install_with()
  local seen_binary, seen_checksum = false, false
  for _, call in ipairs(curl_calls()) do
    local url = call.args[#call.args]
    seen_binary = seen_binary or url == 'https://github.com/wahidyankf/media-glance/releases/download/v0.6.0/' .. ASSET
    seen_checksum = seen_checksum
      or url == 'https://github.com/wahidyankf/media-glance/releases/download/v0.6.0/' .. ASSET .. '.sha256'
  end
  expect(seen_binary and seen_checksum, 'the binary and its sha256 file were not both downloaded')
end

-- @scenario specs/behaviours/installer.feature: Install refuses a malformed checksum file
local function test_install_refuses_malformed_checksum_file()
  local rows = {
    { DIGEST .. '  ' .. ASSET, DIGEST .. '  ' .. ASSET },
    { DIGEST:sub(1, 63) .. '  ' .. ASSET },
    { DIGEST .. '  media-glance_v0.6.0_other' },
  }
  for _, lines in ipairs(rows) do
    start()
    release({ checksum_lines = lines })
    local path = install_with()
    expect(path == nil, 'a malformed checksum file was accepted')
    expect_notice('media-glance.nvim: could not install: release checksum response is invalid', ERROR)
    expect(host:stat(CACHE .. '/v0.6.0/media-glance') == nil, 'a binary was published')
  end
end

-- @scenario specs/behaviours/installer.feature: Install refuses a binary whose SHA-256 does not match
local function test_install_refuses_binary_with_wrong_sha256()
  start()
  release({ actual = string.rep('b', 64) })
  local path = install_with()
  expect(path == nil, 'a binary with the wrong digest was installed')
  expect_notice('media-glance.nvim: could not install: release checksum does not match', ERROR)
  expect(host:stat(CACHE .. '/v0.6.0/media-glance') == nil, 'a binary appeared in the cache')
end

-- @scenario specs/behaviours/installer.feature: Install refuses a binary that reports another version or protocol
local function test_install_refuses_binary_with_other_version_or_protocol()
  local rows = {
    vim.json.encode({ version = 'v0.5.0', protocol = 1 }),
    vim.json.encode({ version = 'v0.6.0', protocol = 2 }),
  }
  for _, version_json in ipairs(rows) do
    start()
    release({ version_json = version_json })
    expect(install_with() == nil, 'an incompatible binary was installed')
    expect_notice('media-glance.nvim: could not install: release binary has an incompatible version or protocol', ERROR)
    expect(host:stat(CACHE .. '/v0.6.0/media-glance') == nil, 'an incompatible binary appeared in the cache')
  end
end

-- @scenario specs/behaviours/installer.feature: Install publishes a verified binary into the versioned cache
local function test_install_publishes_verified_binary_after_every_check()
  start()
  release({})
  local path, failure = install_with()
  expect(path == CACHE .. '/v0.6.0/media-glance' and failure == nil, 'the installed path was not reported')
  expect(#world.checks == 2, 'expected the checksum and the version probe')
  for _, check in ipairs(world.checks) do
    expect(not check.published, check.name .. ' ran after the binary was published')
  end
  expect(host:stat(path) ~= nil, 'the verified binary was not published')
end

-- @scenario specs/behaviours/installer.feature: An install call returns the path or nil with the reason
local function test_install_call_returns_path_or_reason()
  start()
  release({})
  local path, failure = setup_plugin({ cache_dir = CACHE }).install()
  expect(path == CACHE .. '/v0.6.0/media-glance' and failure == nil, 'success did not return the path alone')
  start()
  release({ curl_error = 'HTTP failure' })
  path, failure = setup_plugin({ cache_dir = CACHE }).install()
  expect(path == nil and type(failure) == 'string' and failure ~= '', 'failure did not return a reason')
end

-- @scenario specs/behaviours/installer.feature: Open list and close never download a missing binary
local function test_open_list_close_never_download_missing_binary()
  for _, command in ipairs({ 'open', 'list', 'close' }) do
    start()
    release({})
    local media = setup_plugin({})
    media[command]()
    host:flush()
    expect(#curl_calls() == 0, command .. ' started a download')
    expect_notice_starts('media-glance.nvim: binary is unavailable', ERROR)
    local message = world.notices[#world.notices].message
    expect(
      message:find('MediaGlanceInstall', 1, true) and message:find('binary', 1, true),
      command .. ' notice omits guidance'
    )
  end
end

-- @scenario specs/behaviours/installer.feature: A second install is refused while the lock folder exists
local function test_second_install_refused_while_lock_exists()
  start()
  release({})
  host:make_dirs(CACHE .. '/v0.6.0')
  host:make_dir(CACHE .. '/v0.6.0/install.lock', 448)
  expect(install_with() == nil, 'a locked install proceeded')
  expect_notice_starts('media-glance.nvim: could not install: installation is already locked or unavailable', ERROR)
  expect(#curl_calls() == 0, 'a locked install started a download')
end

-- @scenario specs/behaviours/installer.feature: The lock folder is removed after a failed install
local function test_lock_folder_removed_after_failed_install()
  start()
  release({ curl_error = 'HTTP failure' })
  expect(install_with() == nil, 'a failed download reported success')
  expect(host:stat(CACHE .. '/v0.6.0/install.lock') == nil, 'the lock folder remained')
end

-- @scenario specs/behaviours/installer.feature: Each download or check step is abandoned after its time limit
local function test_each_step_is_abandoned_after_its_limit()
  start()
  release({ curl_hang = true })
  expect(install_with() == nil, 'a stalled connection or download was not abandoned')
  local first = curl_calls()[1].args
  expect(has_arg(first, '--connect-timeout') and has_arg(first, '10'), 'connect is not limited to 10 seconds')
  expect(has_arg(first, '--max-time') and has_arg(first, '60'), 'download is not limited to 60 seconds')
  expect(curl_calls()[1].options.timeout == 65000, 'the download subprocess has no bound')

  start()
  release({ version_hang = true })
  expect(install_with() == nil, 'a stalled version probe was not abandoned')
  for _, call in ipairs(world.calls) do
    if call.args[2] == 'version' then
      expect(call.options.timeout == 5000, 'the version probe is not limited to 5 seconds')
    end
  end

  start()
  release({ checksum_hang = true })
  expect(install_with() == nil, 'a stalled checksum command was not abandoned')
  for _, call in ipairs(world.calls) do
    if call.args[1] == 'shasum' or call.args[1] == 'sha256sum' then
      expect(call.options.timeout == 10000, 'the checksum command is not limited to 10 seconds')
    end
  end
end

-- @scenario specs/behaviours/installer.feature: A refused install reports the reason as could not install
local function test_refused_install_reports_reason()
  local rows = {
    { options = { cache_dir = 'relative/cache' }, notice = 'cache directory must be absolute' },
    {
      options = { cache_dir = CACHE },
      release = { platform = { sysname = 'FreeBSD', machine = 'amd64' } },
      notice = 'unsupported platform: FreeBSD/amd64',
    },
    {
      options = { cache_dir = CACHE },
      release = { curl = false },
      notice = 'curl is required for explicit installation',
    },
    {
      options = { cache_dir = CACHE },
      release = { shasum = false, sha256sum = false },
      notice = 'shasum or sha256sum is required to verify the release',
    },
  }
  for _, row in ipairs(rows) do
    start()
    release(row.release or {})
    expect(install_with(row.options) == nil, 'a refused install returned a path')
    expect_notice('media-glance.nvim: could not install: ' .. row.notice, ERROR)
    expect(#curl_calls() == 0, 'a refused install downloaded something')
  end
end

-- @scenario specs/behaviours/installer.feature: A failed download shows the error text from curl
local function test_failed_download_shows_curl_error_text()
  start()
  release({ curl_error = 'The requested URL returned error 404' })
  expect(install_with() == nil, 'a 404 download reported success')
  expect_notice('media-glance.nvim: could not install: The requested URL returned error 404', ERROR)
end

-- @scenario specs/behaviours/installer.feature: A failed chmod publish or lock cleanup is reported as could not install
local function test_failed_chmod_publish_or_cleanup_is_reported()
  local rows = {
    {
      prepare = function()
        host:override('vim.uv.fs_chmod', function()
          return nil, 'chmod failure'
        end)
      end,
      prefix = 'media-glance.nvim: could not install: could not make binary executable',
    },
    {
      prepare = function()
        host:override('vim.uv.fs_rename', function()
          return nil, 'rename failure'
        end)
      end,
      prefix = 'media-glance.nvim: could not install: could not publish binary',
    },
    {
      prepare = function()
        host:override('vim.fn.delete', function(path, flags)
          if path:match 'install%.lock$' then
            return -1
          end
          return host:remove(path, flags)
        end)
      end,
      prefix = 'media-glance.nvim: could not install: could not clean installation lock',
    },
  }
  for _, row in ipairs(rows) do
    start()
    release({})
    row.prepare()
    expect(install_with() == nil, 'a failing step reported success')
    expect_notice_starts(row.prefix, ERROR)
  end
end

-- @scenario specs/behaviours/server-lifecycle.feature: Opening twice in one session reuses the same server
local function test_opening_twice_reuses_the_same_server()
  start()
  local media = setup_plugin({ binary = '/bin/sh' })
  media.open()
  host:flush()
  ready(101, server(57300))
  media.open()
  host:flush()
  expect(#world.browsers == 2, 'the second open did not reach the running server')
  expect(world.browsers[1] == world.browsers[2], 'the second open sent the browser to another address')
  expect(world.next_job == 101, 'the second open started another server')
end

-- @scenario specs/behaviours/server-lifecycle.feature: Reopening while starting keeps the newest saved file
local function test_reopening_while_starting_keeps_newest_file()
  start()
  local media = setup_plugin({ binary = '/bin/sh' })
  host:edit(ROOT .. '/README.md')
  media.open()
  host:flush()
  host:edit(ROOT .. '/nested/notes.md')
  media.open()
  host:flush()
  expect(#world.browsers == 0, 'a browser opened before the server was ready')
  ready(101, server(57300))
  expect(#world.browsers == 1, 'the browser did not open once the server was ready')
  expect(world.browsers[1] == server(57300).url .. '?file=nested%2Fnotes.md', 'the browser did not get the newest file')
  expect(world.next_job == 101, 'the second open started another server')
end

-- @scenario specs/behaviours/server-lifecycle.feature: The browser opens the saved file once the server is ready
local function test_browser_opens_the_saved_file_once_ready()
  start()
  local media = setup_plugin({ binary = '/bin/sh' })
  host:edit(ROOT .. '/nested/notes.md')
  media.open()
  host:flush()
  expect(#world.browsers == 0, 'a browser opened before the server was ready')
  ready(101, server(57300))
  expect(#world.browsers == 1, 'the browser was not opened once the server was ready')
  expect(world.browsers[1] == server(57300).url .. '?file=nested%2Fnotes.md', 'the browser did not get the saved file')
end

-- @scenario specs/behaviours/server-lifecycle.feature: Shutdown and Neovim exit stop only this session's server
local function test_shutdown_and_exit_stop_only_this_session()
  local triggers = {
    function(media)
      media.shutdown()
    end,
    function()
      vim.api.nvim_exec_autocmds('VimLeavePre', {})
    end,
  }
  for _, trigger in ipairs(triggers) do
    -- Another session's server is listed in the state folder; this session owns job 101 only.
    start({ server(57300, OTHER, ROOT, 9001) })
    local media = setup_plugin({ binary = '/bin/sh' })
    media.open()
    host:flush()
    ready(101, server(57301, INSTANCE, ROOT, OWNER_PID))
    trigger(media)
    host:flush()
    expect(sent_stop(101), "this session's server was not asked to stop")
    expect(#world.closed == 1 and world.closed[1][1] == 101, "a job other than this session's server was closed")
    for _, call in ipairs(world.calls) do
      expect(call.args[2] ~= 'stop' or call.args[6] == INSTANCE, "a stop command reached another session's server")
    end
    vim.api.nvim_create_augroup('MediaGlance', { clear = true })
  end
end

-- @scenario specs/behaviours/server-lifecycle.feature: Opening while the server is stopping asks the user to open again
local function test_opening_while_stopping_asks_to_open_again()
  start()
  local media = setup_plugin({ binary = '/bin/sh' })
  media.open()
  host:flush()
  ready(101, server(57300))
  media.shutdown()
  media.open()
  host:flush()
  expect_notice('media-glance.nvim is stopping; open again after it exits.', vim.log.levels.WARN)
  expect(world.next_job == 101, 'a new server was started while the old one was stopping')
end

-- @scenario specs/behaviours/server-lifecycle.feature: Shutdown and Neovim exit stop only this session's server
local function test_exit_waits_for_the_owned_server_to_stop()
  start()
  local media = setup_plugin({ binary = '/bin/sh' })
  media.open()
  host:flush()
  ready(101, server(57300))
  vim.api.nvim_exec_autocmds('VimLeavePre', {})
  host:flush()
  expect(#world.waits == 1, 'Neovim exit did not wait for the owned server to stop')
  expect(
    world.waits[1].jobs[1] == 101 and world.waits[1].timeout == 10000,
    'Neovim exit waited on the wrong job or for the wrong bound'
  )
end

-- @scenario specs/behaviours/server-lifecycle.feature: Shutdown and Neovim exit stop only this session's server
local function test_exit_without_a_server_does_not_wait()
  start()
  setup_plugin({ binary = '/bin/sh' })
  vim.api.nvim_exec_autocmds('VimLeavePre', {})
  host:flush()
  expect(#world.waits == 0, 'Neovim exit waited with no server to stop')
end

local tests = {
  test_setup_creates_each_user_command,
  test_running_setup_again_replaces_the_commands,
  test_setup_creates_no_default_key_mappings,
  test_picker_prompt_names_the_action,
  test_this_session_server_first_then_by_port,
  test_list_with_no_running_server_says_so,
  test_closing_a_chosen_server_reports_success,
  test_telescope_escape_cancels_in_both_modes,
  test_picker_hands_every_labelled_server_to_the_provider,
  test_root_callback_chooses_the_workspace,
  test_default_root_is_global_cwd_not_repo_top,
  test_reopen_does_not_call_root_callback,
  test_registry_defaults_to_state_folder,
  test_sessions_share_servers_only_through_state_directory,
  test_installed_binary_goes_to_versioned_cache,
  test_open_refuses_missing_or_non_executable_binary,
  test_binary_option_replaces_cached_executable,
  test_install_fills_cache_even_with_binary_option,
  test_second_setup_replaces_every_earlier_option,
  test_port_option_has_no_effect,
  test_no_environment_variable_changes_the_server,
  test_operations_that_do_not_answer_are_abandoned,
  test_failing_root_callback_is_reported,
  test_missing_workspace_root_is_unavailable,
  test_server_that_cannot_be_launched_is_reported,
  test_server_not_ready_in_30_seconds_is_shut_down,
  test_server_ready_for_another_owner_is_shut_down,
  test_unexpected_exit_reports_own_error_text,
  test_browser_failure_is_reported_with_reason,
  test_browser_spawn_failure_is_reported_with_reason,
  test_failed_or_invalid_server_list_is_reported,
  test_failed_stop_is_reported_with_reason,
  test_pipe_failure_reported_only_when_both_steps_fail,
  test_install_fetches_release_for_each_platform,
  test_install_downloads_over_https_with_tls_1_2,
  test_install_fetches_binary_and_checksum,
  test_install_refuses_malformed_checksum_file,
  test_install_refuses_binary_with_wrong_sha256,
  test_install_refuses_binary_with_other_version_or_protocol,
  test_install_publishes_verified_binary_after_every_check,
  test_install_call_returns_path_or_reason,
  test_open_list_close_never_download_missing_binary,
  test_second_install_refused_while_lock_exists,
  test_lock_folder_removed_after_failed_install,
  test_each_step_is_abandoned_after_its_limit,
  test_refused_install_reports_reason,
  test_failed_download_shows_curl_error_text,
  test_failed_chmod_publish_or_cleanup_is_reported,
  test_opening_twice_reuses_the_same_server,
  test_reopening_while_starting_keeps_newest_file,
  test_browser_opens_the_saved_file_once_ready,
  test_shutdown_and_exit_stop_only_this_session,
  test_exit_waits_for_the_owned_server_to_stop,
  test_exit_without_a_server_does_not_wait,
  test_opening_while_stopping_asks_to_open_again,
}

local failures = {}
for _, test in ipairs(tests) do
  local ok, failure = xpcall(test, debug.traceback)
  if not ok then
    failures[#failures + 1] = failure
  end
  if host then
    host:restore()
  end
  package.loaded['media-glance'] = nil
  package.loaded['media-glance.install'] = nil
  package.loaded['telescope.actions'] = nil
  vim.bo.filetype = ''
end
assert(#failures == 0, table.concat(failures, '\n'))
print 'media-glance behaviour unit scenarios: OK'
