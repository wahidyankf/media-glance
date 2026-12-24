-- Behaviour scenarios for the editor commands, the installer and the server lifecycle, proved in real headless Neovim processes. Plugin
-- scenarios run in child Neovim instances driven over RPC and use the real built viewer; installer scenarios run the
-- real installer with fake curl and checksum tools first on PATH. The fixture adapters are: a picker that records its
-- prompt and rows, a browser that records URLs, a clipboard provider, a telescope.actions module, and, for the
-- scenarios that need a server to fail in a chosen way, a fake viewer script.
local REPO = vim.uv.fs_realpath(vim.fn.getcwd())
local BUILD = REPO .. '/build/media-glance'
assert(vim.fn.executable(BUILD) == 1, 'run pnpm run build explicitly before behaviour integration')
local FIXTURE = vim.fn.tempname() .. '-media-glance-behaviour'
vim.fn.mkdir(FIXTURE, 'p')
FIXTURE = vim.uv.fs_realpath(FIXTURE)
local SOCKETS = dofile(REPO .. '/test/lua/socket-directory.lua')(FIXTURE)
local DIGEST = string.rep('a', 64)
local INSTANCE = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
local ASSET_DARWIN = 'media-glance_v0.6.0_darwin_arm64'

local function dir(name)
  local path = FIXTURE .. '/' .. name
  vim.fn.mkdir(path, 'p')
  return path
end

local function write(path, lines)
  vim.fn.writefile(lines, path)
end

local function script(path, body)
  write(path, vim.split(body, '\n', { plain = true }))
  assert(vim.uv.fs_chmod(path, 493))
end

local WS = dir 'workspace'
dir 'workspace/docs'
write(WS .. '/docs/notes.md', { '# notes' })
write(WS .. '/README.md', { '# readme' })
WS = vim.uv.fs_realpath(WS)

-- System tools the fake scripts call, and the fake release tools. Each scenario's PATH chooses which fakes are visible.
local REAL = dir 'real-tools'
for _, name in ipairs({ 'sleep', 'cat', 'cp', 'rm', 'mkdir', 'chmod' }) do
  local target = vim.fn.exepath(name)
  assert(target ~= '', 'missing system tool ' .. name)
  assert(vim.uv.fs_symlink(target, REAL .. '/' .. name))
end
local FAKES = dir 'fakes'
local VIEWER = FAKES .. '/viewer.sh'
script(
  VIEWER,
  [==[#!/bin/sh
if [ "$1" = version ]; then
  if [ -n "$MG_FAKE_VERSION_HANG" ]; then exec sleep 30; fi
  if [ -e "${0%/*/*}/media-glance" ]; then printf 'version published\n' >> "$MG_FAKE_LOG"; else printf 'version unpublished\n' >> "$MG_FAKE_LOG"; fi
  printf '%s\n' "$MG_FAKE_VERSION_JSON"
fi
exit 0
]==]
)
script(
  FAKES .. '/curl',
  [==[#!/bin/sh
printf '%s\n' "$*" >> "$MG_FAKE_LOG"
out=
url=
while [ $# -gt 0 ]; do
  case "$1" in
    --output) out=$2; shift 2 ;;
    --proto|--proto-redir|--connect-timeout|--max-time) shift 2 ;;
    --*) shift ;;
    *) url=$1; shift ;;
  esac
done
if [ -n "$MG_FAKE_CURL_ERROR" ]; then printf '%s\n' "$MG_FAKE_CURL_ERROR" >&2; exit 22; fi
name=${url##*/}
case "$name" in
  *.sha256)
    asset=${name%.sha256}
    case "$MG_FAKE_CHECKSUM" in
      two) printf '%s  %s\n%s  %s\n' "$MG_FAKE_DIGEST" "$asset" "$MG_FAKE_DIGEST" "$asset" > "$out" ;;
      short) printf '%s  %s\n' "${MG_FAKE_DIGEST%?}" "$asset" > "$out" ;;
      other) printf '%s  %s\n' "$MG_FAKE_DIGEST" "media-glance_v0.6.0_other" > "$out" ;;
      *) printf '%s  %s\n' "$MG_FAKE_DIGEST" "$asset" > "$out" ;;
    esac ;;
  *)
    cp "$MG_FAKE_VIEWER" "$out"
    if [ -n "$MG_FAKE_STUCK" ]; then d=${out%/*}/stuck; mkdir "$d"; printf x > "$d/file"; chmod 555 "$d"; fi ;;
esac
exit 0
]==]
)
local CHECKSUM_BODY = [==[#!/bin/sh
for file in "$@"; do :; done
printf '%s %s\n' "$0" "$*" >> "$MG_FAKE_LOG"
if [ -e "${file%/*/*}/media-glance" ]; then printf 'checksum published\n' >> "$MG_FAKE_LOG"; else printf 'checksum unpublished\n' >> "$MG_FAKE_LOG"; fi
if [ -n "$MG_FAKE_HASH_HANG" ]; then exec sleep 30; fi
if [ -n "$MG_FAKE_REMOVE_BINARY" ]; then rm -f "$file"; fi
printf '%s  %s\n' "$MG_FAKE_ACTUAL" "$file"
exit 0
]==]
script(FAKES .. '/sha256sum', CHECKSUM_BODY)
script(FAKES .. '/shasum', CHECKSUM_BODY)
-- Fake viewer for the scenarios where a server fails in a chosen way.
local SERVER = FAKES .. '/server.sh'
script(
  SERVER,
  [==[#!/bin/sh
case "$1" in
  list)
    case "$MG_FAKE_MODE" in
      hang-list) exec sleep 60 ;;
      list-unreadable) printf 'registry unreadable' >&2; exit 1 ;;
      list-invalid) printf '%s\n' '{"type":"list","version":1,"servers":[{"type":"ready","version":2}]}' ;;
      *) printf '%s\n' "$MG_FAKE_LIST" ;;
    esac ;;
  stop)
    case "$MG_FAKE_MODE" in
      hang-stop) exec sleep 60 ;;
      stop-refused) printf 'media viewer: refusing to stop unverified server' >&2; exit 1 ;;
      *) printf '%s\n' '{"type":"stopped","version":1,"instance":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}' ;;
    esac ;;
  serve)
    case "$MG_FAKE_MODE" in
      serve-hang) exec cat > /dev/null ;;
      serve-wrong) printf '%s\n' "$MG_FAKE_WRONG"; exec cat > /dev/null ;;
      exit-bind) printf 'bind failed\n' >&2; exit 3 ;;
      exit-plain) exit 3 ;;
    esac ;;
esac
exit 0
]==]
)
local LIST_JSON = vim.json.encode({
  type = 'list',
  version = 1,
  servers = {
    {
      type = 'ready',
      version = 1,
      instance = INSTANCE,
      root = WS,
      port = 57300,
      url = 'http://127.0.0.1:57300/v/' .. DIGEST .. '/',
      ownerPid = 1,
      pid = 12345,
    },
  },
})
local WRONG_JSON = vim.json.encode({
  type = 'ready',
  version = 1,
  instance = INSTANCE,
  root = '/elsewhere',
  port = 57300,
  url = 'http://127.0.0.1:57300/v/' .. DIGEST .. '/',
  ownerPid = 1,
  pid = 12345,
})

-- The PATH sets: the fake release tools that are visible, always followed by the system tools.
local function path_with(names)
  local set = dir('path-' .. table.concat(names, '-'))
  for _, name in ipairs(names) do
    assert(vim.uv.fs_symlink(FAKES .. '/' .. name, set .. '/' .. name))
  end
  return set .. ':' .. REAL
end
local PATH_FULL = path_with({ 'curl', 'shasum', 'sha256sum' })
local PATH_NO_SHASUM = path_with({ 'curl', 'sha256sum' })
local PATH_NO_CURL = path_with({ 'shasum', 'sha256sum' })
local PATH_NO_SHA = path_with({ 'curl' })
-- An opener that is on PATH under the name nvim runs on this platform, but cannot start: its interpreter is missing.
local OPENER = vim.uv.os_uname().sysname == 'Darwin' and 'open' or 'xdg-open'
local BAD_OPENER_DIR = dir 'bad-opener'
script(BAD_OPENER_DIR .. '/' .. OPENER, '#!/nonexistent/media-glance-interpreter')
local BAD_OPENER_PATH = BAD_OPENER_DIR .. ':' .. REAL

-- The child's init file: the real plugin, plus fixture adapters for the host surfaces a headless run lacks.
local INIT = FIXTURE .. '/init.lua'
write(INIT, {
  'vim.opt.rtp:prepend(' .. vim.inspect(REPO) .. ')',
  'notices, browser_urls, picker, telescope_fixture, telescope_closed, real_browser = {}, {}, nil, false, {}, false',
  'clipboard_store, clipboard_refuse, root_calls = {}, false, 0',
  'local original_open = vim.ui.open',
  'vim.notify = function(message, level) table.insert(notices, { message = message, level = level or vim.log.levels.INFO }) end',
  'vim.ui.open = function(url, ...)',
  '  if real_browser then return original_open(url, ...) end',
  '  table.insert(browser_urls, url)',
  '  return {}',
  'end',
  'vim.g.clipboard = {',
  "  name = 'fixture', cache_enabled = 0,",
  "  copy = { ['+'] = function(lines) if clipboard_refuse then error('clipboard refused') end; clipboard_store['+'] = lines end,",
  "    ['*'] = function(lines) clipboard_store['*'] = lines end },",
  "  paste = { ['+'] = function() return { clipboard_store['+'] or {}, 'v' } end,",
  "    ['*'] = function() return { clipboard_store['*'] or {}, 'v' } end },",
  '}',
  'function wait_for(predicate, timeout) return vim.wait(timeout, predicate, 20) end',
  'package.loaded["telescope.actions"] = { close = function(buffer)',
  '  table.insert(telescope_closed, buffer)',
  '  if picker then picker.cancel() end',
  'end }',
  'vim.ui.select = function(items, options, callback)',
  '  local previous = vim.api.nvim_get_current_win()',
  '  local buffer = vim.api.nvim_create_buf(false, true)',
  "  vim.bo[buffer].buftype = 'nofile'",
  '  local labels = {}',
  '  for _, item in ipairs(items) do labels[#labels + 1] = options.format_item(item) end',
  '  vim.api.nvim_buf_set_lines(buffer, 0, -1, false, labels)',
  "  local window = vim.api.nvim_open_win(buffer, true, { relative = 'editor', row = 1, col = 1, width = 60, height = math.max(#items, 1), style = 'minimal' })",
  '  local function finish(cancel)',
  '    if not picker or picker.buffer ~= buffer then return end',
  '    local selected = (not cancel) and items[vim.api.nvim_win_get_cursor(window)[1]] or nil',
  '    picker = nil',
  '    if vim.api.nvim_win_is_valid(window) then vim.api.nvim_win_close(window, true) end',
  '    if vim.api.nvim_win_is_valid(previous) then vim.api.nvim_set_current_win(previous) end',
  '    callback(selected)',
  '  end',
  '  picker = { items = items, labels = labels, prompt = options.prompt, buffer = buffer, cancel = function() finish(true) end }',
  '  if telescope_fixture then vim.bo[buffer].filetype = "TelescopePrompt" end',
  "  vim.keymap.set('n', '<CR>', function() finish(false) end, { buffer = buffer })",
  "  vim.keymap.set('n', '<Esc>', function() finish(true) end, { buffer = buffer })",
  'end',
})

local children, state_dirs, failures = {}, {}, {}

local function expect(value, message)
  assert(value, message)
end

local function wait_until(predicate, message, timeout)
  assert(vim.wait(timeout or 8000, predicate, 20), message)
end

local function child(options)
  options = options or {}
  local index = #children + 1
  local socket = SOCKETS .. '/child-' .. index .. '.sock'
  local env = { PATH = options.path or REAL }
  for name, value in pairs(options.env or {}) do
    env[name] = value
  end
  local job = vim.fn.jobstart({ vim.v.progpath, '--headless', '-u', INIT, '-i', 'NONE', '--listen', socket }, {
    cwd = options.cwd or WS,
    env = env,
  })
  assert(job > 0, 'isolated Neovim failed to launch')
  local c = { job = job }
  children[#children + 1] = c
  wait_until(function()
    return vim.uv.fs_stat(socket) ~= nil
  end, 'Neovim socket unavailable')
  c.channel = vim.fn.sockconnect('pipe', socket, { rpc = true })
  assert(c.channel > 0, 'RPC socket refused')
  return c
end

local function rpc(c, code, args)
  return vim.rpcrequest(c.channel, 'nvim_exec_lua', code, args or {})
end

local function keys(c, input)
  vim.rpcnotify(c.channel, 'nvim_input', input)
end

local function expect_rpc(c, expression, message, timeout)
  expect(rpc(c, ('return wait_for(function() return %s end, %d)'):format(expression, timeout or 8000)), message)
end

local function setup_child(c, options, extra)
  local code = ('local o = %s; require("media-glance").setup(o)'):format(vim.inspect(options))
  if extra then
    code = ('local o = %s; %s; require("media-glance").setup(o)'):format(vim.inspect(options), extra)
  end
  rpc(c, code)
end

local function last_notice(c)
  return rpc(c, 'return notices[#notices]')
end

local function expect_notice(c, text, level)
  local notice = last_notice(c)
  expect(notice and notice.message == text, 'expected notice "' .. text .. '" but got ' .. vim.inspect(notice))
  expect(notice.level == (level or vim.log.levels.INFO), 'notice has the wrong level: ' .. vim.inspect(notice))
end

local function expect_notice_starts(c, prefix, level)
  local notice = last_notice(c)
  expect(
    notice and notice.message:sub(1, #prefix) == prefix,
    'expected a notice starting "' .. prefix .. '" but got ' .. vim.inspect(notice)
  )
  expect(notice.level == (level or vim.log.levels.INFO), 'notice has the wrong level: ' .. vim.inspect(notice))
end

local function list(state)
  local result = vim.system({ BUILD, 'list', '--state-dir', state }, { text = true }):wait(10000)
  assert(result.code == 0, 'list failed: ' .. (result.stderr or ''))
  return vim.json.decode(result.stdout).servers
end

local function state_dir(name)
  local path = dir('state-' .. name)
  table.insert(state_dirs, path)
  return path
end

-- A viewer owned by this test process, so it outlives the scenario and is stopped at cleanup.
local function foreign_server(state, root)
  return vim.fn.jobstart({
    BUILD,
    'serve',
    '--root',
    root,
    '--owner-pid',
    tostring(vim.fn.getpid()),
    '--state-dir',
    state,
    '--initial-file',
    '',
  }, { stdin = 'pipe' })
end

local function open_owned(c, count)
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, ('#browser_urls >= %d'):format(count or 1), 'the owned server did not become ready')
end

local function registry_files(state)
  return vim.fn.glob(state .. '/*.json', false, true)
end

local function install_env(name, extra)
  local root = dir('install-' .. name)
  local env = {
    MG_FAKE_LOG = root .. '/log.txt',
    MG_FAKE_VIEWER = VIEWER,
    MG_FAKE_DIGEST = DIGEST,
    MG_FAKE_ACTUAL = DIGEST,
    MG_FAKE_VERSION_JSON = '{"version":"v0.6.0","protocol":1}',
    XDG_CACHE_HOME = root .. '/cache',
    XDG_STATE_HOME = root .. '/state',
  }
  for key, value in pairs(extra or {}) do
    env[key] = value
  end
  return env, root
end

local function installed_path(root)
  return root .. '/cache/nvim/media-glance/v0.6.0/media-glance'
end

local function log_lines(root)
  if vim.fn.filereadable(root .. '/log.txt') == 1 then
    return vim.fn.readfile(root .. '/log.txt')
  end
  return {}
end

local function install(c)
  return rpc(c, 'local path, failure = require("media-glance").install(); return { path = path, failure = failure }')
end

local function has_line(lines, text)
  for _, line in ipairs(lines) do
    if line:find(text, 1, true) then
      return true
    end
  end
  return false
end

-- @scenario specs/behaviours/editor-commands.feature: Setup creates each user command
-- @scenario specs/behaviours/editor-commands.feature: Running setup again replaces the commands without an error
-- @scenario specs/behaviours/editor-commands.feature: Setup creates no default key mappings
local function test_setup_commands_and_keymaps()
  local c = child({})
  local result = rpc(
    c,
    [==[
    local media = require 'media-glance'
    local before = #vim.api.nvim_get_keymap 'n'
    local ok, failure = pcall(media.setup, { binary = ... })
    local again_ok, again_failure = pcall(media.setup, { binary = ... })
    local exists = {}
    for _, name in ipairs({ 'MediaGlanceOpen', 'MediaGlanceList', 'MediaGlanceClose', 'MediaGlanceCopy', 'MediaCopy', 'MediaGlanceInstall' }) do
      exists[name] = vim.fn.exists(':' .. name) == 2
    end
    return { ok = ok, failure = failure, again_ok = again_ok, again_failure = again_failure, exists = exists, keymaps = #vim.api.nvim_get_keymap 'n' - before }
  ]==],
    { BUILD }
  )
  expect(result.ok, 'setup failed: ' .. tostring(result.failure))
  expect(result.again_ok, 'second setup failed: ' .. tostring(result.again_failure))
  for name, present in pairs(result.exists) do
    expect(present, 'user command ' .. name .. ' is missing after setup')
  end
  expect(result.keymaps == 0, 'setup created ' .. result.keymaps .. ' normal mode mappings')
end

-- @scenario specs/behaviours/editor-commands.feature: The picker prompt names the action and the Enter and Escape keys
-- @scenario specs/behaviours/editor-commands.feature: This session's server is listed first, then the others by port
-- @scenario specs/behaviours/editor-commands.feature: Filtering the server list depends on the picker provider
local function test_picker_prompts_order_and_rows()
  local state = state_dir 'picker'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state })
  open_owned(c)
  foreign_server(state, WS)
  foreign_server(state, WS)
  wait_until(function()
    return #list(state) == 3
  end, 'the two foreign servers did not start')
  local prompts = {
    { 'MediaGlanceList', 'Open media server (Enter opens, Esc cancels)' },
    { 'MediaGlanceCopy', 'Copy media server URL (Enter copies, Esc cancels)' },
    { 'MediaGlanceClose', 'Close media server (Enter stops, Esc cancels)' },
  }
  for _, row in ipairs(prompts) do
    rpc(c, ('vim.cmd("%s")'):format(row[1]))
    expect_rpc(c, 'picker ~= nil', 'the ' .. row[1] .. ' picker did not open')
    expect(rpc(c, 'return picker.prompt') == row[2], 'wrong prompt for ' .. row[1])
    keys(c, '<Esc>')
    expect_rpc(c, 'picker == nil', 'Escape did not close the picker')
  end
  rpc(c, 'vim.cmd("MediaGlanceList")')
  expect_rpc(c, 'picker ~= nil', 'the list picker did not open')
  local rows = rpc(
    c,
    [==[
    local out = {}
    for index, item in ipairs(picker.items) do
      out[index] = { port = item.port, owner = item.ownerPid, label = picker.labels[index] }
    end
    return { rows = out, self_pid = vim.fn.getpid(), root = picker.items[1].root }
  ]==]
  )
  keys(c, '<Esc>')
  expect(#rows.rows == 3, 'the picker did not list all three servers')
  expect(rows.rows[1].owner == rows.self_pid, 'this session server was not listed first')
  expect(rows.rows[2].port < rows.rows[3].port, 'the other servers were not ordered by port')
  for _, row in ipairs(rows.rows) do
    expect(
      row.label:find(WS .. ' | owner ', 1, true) and row.label:find(':' .. row.port, 1, true),
      'a row lacks root or port: ' .. row.label
    )
  end
end

-- @scenario specs/behaviours/editor-commands.feature: Enter confirms the highlighted server in a picker
-- @scenario specs/behaviours/editor-commands.feature: Copy puts the server URL with the focused file in the plus register
-- @scenario specs/behaviours/editor-commands.feature: Copy notifies the URL at information level even if the clipboard fails
-- @scenario specs/behaviours/editor-commands.feature: Copy starts and stops no server
local function test_copy_enter_register_and_no_lifecycle()
  local state = state_dir 'copy'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state })
  rpc(c, 'vim.cmd.edit(vim.fn.fnameescape(...))', { WS .. '/docs/notes.md' })
  open_owned(c)
  local before = list(state)
  expect(#before == 1, 'expected one running server before copy')
  local base = rpc(c, 'return #notices')
  rpc(c, 'vim.cmd("MediaGlanceCopy")')
  expect_rpc(c, 'picker ~= nil', 'the copy picker did not open')
  keys(c, '<CR>')
  expect_rpc(c, ('#notices == %d'):format(base + 1), 'copy did not notify')
  local url = last_notice(c).message
  expect(last_notice(c).level == vim.log.levels.INFO, 'copy notice is not at information level')
  expect(url:find('file=docs%2Fnotes.md', 1, true), 'copied URL lacks the focused file query')
  expect(vim.trim(rpc(c, 'return vim.fn.getreg("+")')) == url, 'the plus register does not hold the copied URL')
  rpc(c, 'clipboard_refuse = true')
  rpc(c, 'vim.cmd("MediaGlanceCopy")')
  expect_rpc(c, 'picker ~= nil', 'the second copy picker did not open')
  keys(c, '<CR>')
  expect_rpc(c, ('#notices == %d'):format(base + 2), 'a refused clipboard write did not notify')
  expect_notice(c, url, vim.log.levels.INFO)
  local answer = vim.system({ 'curl', '--fail', '--silent', url }, { text = true }):wait(10000)
  expect(answer.code == 0 and answer.stdout:find('html', 1, true), 'the copied server no longer answers')
  local after = list(state)
  expect(
    #after == 1 and after[1].instance == before[1].instance and after[1].pid == before[1].pid,
    'copy started or stopped a server'
  )
end

-- @scenario specs/behaviours/editor-commands.feature: Closing a chosen server stops it and reports success
local function test_closing_chosen_server_reports_success()
  local state = state_dir 'close'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state })
  open_owned(c)
  local running = list(state)[1]
  rpc(c, 'vim.cmd("MediaGlanceClose")')
  expect_rpc(c, 'picker ~= nil', 'the close picker did not open')
  keys(c, '<CR>')
  expect_rpc(c, '#notices == 2', 'closing did not report')
  expect_notice(c, ('media-glance.nvim stopped: %s (port %d)'):format(WS, running.port), vim.log.levels.INFO)
  wait_until(function()
    return #list(state) == 0
  end, 'the chosen server did not stop')
end

-- @scenario specs/behaviours/editor-commands.feature: Escape cancels a Telescope server picker in insert and normal mode
local function test_telescope_escape_in_both_modes()
  local state = state_dir 'telescope'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state })
  open_owned(c)
  rpc(c, 'telescope_fixture = true')
  for index, mode_keys in ipairs({ { 'i', '<Esc>' }, { '<Esc>' } }) do
    rpc(c, 'vim.cmd("MediaGlanceList")')
    expect_rpc(c, 'picker ~= nil', 'the Telescope-style picker did not open')
    local buffer = rpc(c, 'return picker.buffer')
    for _, input in ipairs(mode_keys) do
      keys(c, input)
    end
    expect_rpc(c, 'picker == nil', 'Escape did not close the picker')
    expect(rpc(c, 'return telescope_closed[#telescope_closed]') == buffer, 'Escape closed another buffer')
    expect(rpc(c, 'return #telescope_closed') == index, 'Escape did not close the picker once')
  end
  expect(#list(state) == 1, 'Escape acted on a server')
end

-- @scenario specs/behaviours/editor-commands.feature: A list with no running server says so
local function test_list_without_servers_says_so()
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state_dir 'empty' })
  rpc(c, 'vim.cmd("MediaGlanceList")')
  expect_rpc(c, '#notices == 1', 'the empty list did not notify')
  expect_notice(c, 'media-glance.nvim: no running servers.', vim.log.levels.INFO)
end

-- @scenario specs/behaviours/editor-commands.feature: The root callback chooses the workspace the server serves
local function test_root_callback_chooses_workspace()
  local state = state_dir 'root'
  local custom = dir 'custom-root'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state }, ('o.root = function() return %q end'):format(custom))
  open_owned(c)
  expect(list(state)[1].root == vim.uv.fs_realpath(custom), 'the server did not serve the callback workspace')
end

-- @scenario specs/behaviours/editor-commands.feature: Without a root callback the global working directory is served
local function test_default_root_is_global_cwd()
  local state = state_dir 'cwd'
  local repo = dir 'repo'
  vim.system({ 'git', 'init', '-q', repo }):wait()
  local sub = dir 'repo/sub'
  local c = child({})
  rpc(c, 'vim.cmd("cd " .. vim.fn.fnameescape(...))', { sub })
  setup_child(c, { binary = BUILD, state_dir = state })
  open_owned(c)
  expect(
    list(state)[1].root == vim.uv.fs_realpath(sub),
    'the server served the repository top instead of the global directory'
  )
end

-- @scenario specs/behaviours/editor-commands.feature: Reopening an owned server does not call the root callback again
local function test_reopen_does_not_call_root_callback()
  local state = state_dir 'reopen'
  local c = child({})
  rpc(c, 'root_calls = 0')
  setup_child(
    c,
    { binary = BUILD, state_dir = state },
    'o.root = function() root_calls = root_calls + 1; return vim.fn.getcwd() end'
  )
  open_owned(c)
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, '#browser_urls >= 2', 'reopen did not reuse the owned server')
  expect(rpc(c, 'return root_calls') == 1, 'the root callback ran again')
end

-- @scenario specs/behaviours/editor-commands.feature: The registry defaults to the state folder for media-glance
local function test_registry_defaults_to_state_folder()
  local xdg = dir 'xdg-default-state'
  local c = child({ env = { XDG_STATE_HOME = xdg } })
  setup_child(c, { binary = BUILD })
  open_owned(c)
  local default = xdg .. '/nvim/media-glance'
  table.insert(state_dirs, default)
  expect(#registry_files(default) == 1, 'the registry record is not in the media-glance state folder')
end

-- @scenario specs/behaviours/editor-commands.feature: Sessions find each other's servers only through a shared state directory
local function test_sessions_share_servers_only_through_state_directory()
  local first_state, second_state = state_dir 'session-a', state_dir 'session-b'
  local first = child({})
  setup_child(first, { binary = BUILD, state_dir = first_state })
  open_owned(first)
  local second = child({})
  setup_child(second, { binary = BUILD, state_dir = second_state })
  rpc(second, 'vim.cmd("MediaGlanceList")')
  expect_rpc(second, '#notices == 1', 'the second session did not report its list')
  expect_notice(second, 'media-glance.nvim: no running servers.', vim.log.levels.INFO)
  expect(#list(first_state) == 1, 'the first session lost its server')
end

-- @scenario specs/behaviours/editor-commands.feature: Installed binaries go to a versioned folder in the cache folder
-- @scenario specs/behaviours/editor-commands.feature: Installing fills the cache folder even when a binary option is set
-- @scenario specs/behaviours/editor-commands.feature: The binary option replaces the cached executable
-- The executable the owned server runs from. Linux exposes it under /proc; macOS has no /proc, and ps -o comm= prints
-- the executable's full path there. Both are resolved the way BUILD is.
local function viewer_executable(state)
  local pid = tostring(list(state)[1].pid)
  if vim.uv.os_uname().sysname == 'Darwin' then
    local result = vim.system({ 'ps', '-o', 'comm=', '-p', pid }, { text = true }):wait(10000)
    assert(result.code == 0, 'ps could not report the server executable: ' .. (result.stderr or ''))
    return vim.uv.fs_realpath(vim.trim(result.stdout))
  end
  return vim.uv.fs_readlink('/proc/' .. pid .. '/exe')
end

local function test_install_cache_and_binary_option()
  local env, root = install_env 'cache'
  local state = root .. '/state/nvim/media-glance'
  table.insert(state_dirs, state)
  local c = child({ env = env, path = PATH_FULL })
  setup_child(c, { binary = BUILD })
  open_owned(c)
  expect(viewer_executable(state) == vim.uv.fs_realpath(BUILD), 'the binary option did not start the server')
  local result = install(c)
  expect(
    result.path == installed_path(root) and result.failure == nil,
    'install did not fill the versioned cache: ' .. tostring(result.failure)
  )
  expect(vim.fn.filereadable(installed_path(root)) == 1, 'the release binary is not in the cache folder')
  rpc(c, 'require("media-glance").shutdown()')
  wait_until(function()
    return #list(state) == 0
  end, 'the owned server did not stop before the restart')
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, '#browser_urls >= 2', 'the binary option did not start the server again')
  expect(viewer_executable(state) == vim.uv.fs_realpath(BUILD), 'the binary option path changed after install')
end

-- @scenario specs/behaviours/editor-commands.feature: A second setup call replaces every earlier option
local function test_second_setup_replaces_earlier_options()
  local env, root = install_env 'second-setup'
  local c = child({ env = env })
  local custom = state_dir 'custom-earlier'
  setup_child(c, { binary = BUILD, state_dir = custom })
  setup_child(c, { binary = BUILD })
  open_owned(c)
  local default = root .. '/state/nvim/media-glance'
  table.insert(state_dirs, default)
  expect(#registry_files(default) == 1, 'the registry record is not in the default state folder')
  expect(#registry_files(custom) == 0, 'the earlier state folder still received the record')
end

-- @scenario specs/behaviours/editor-commands.feature: A port option has no effect and servers use ports 57300 to 57399
local function test_port_option_has_no_effect()
  local state = state_dir 'port'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state, port = 4321 })
  open_owned(c)
  local port = list(state)[1].port
  expect(port >= 57300 and port <= 57399 and port ~= 4321, 'the server did not use a port from 57300 to 57399')
end

-- @scenario specs/behaviours/editor-commands.feature: No environment variable changes the port, root or registry
local function test_environment_variables_change_nothing()
  local xdg = dir 'xdg-env-state'
  local state = state_dir 'env-root'
  local c = child({
    env = { XDG_STATE_HOME = xdg, MEDIA_GLANCE_PORT = '4321', MEDIA_GLANCE_ROOT = REPO, MEDIA_GLANCE_STATE_DIR = state },
  })
  setup_child(c, { binary = BUILD })
  open_owned(c)
  local default = xdg .. '/nvim/media-glance'
  table.insert(state_dirs, default)
  local record = list(default)[1]
  expect(record.root == WS, 'an environment variable changed the root')
  expect(
    record.port >= 57300 and record.port <= 57399 and record.port ~= 4321,
    'an environment variable changed the port'
  )
  expect(#registry_files(state) == 0, 'an environment variable changed the registry folder')
end

-- @scenario specs/behaviours/editor-commands.feature: Open refuses a binary that is missing or not executable
local function test_open_refuses_missing_or_non_executable_binary()
  local not_executable = FIXTURE .. '/not-executable'
  write(not_executable, { '#!/bin/sh' })
  assert(vim.uv.fs_chmod(not_executable, 420))
  local rows =
    { { name = 'missing', options = {} }, { name = 'not-executable', options = { binary = not_executable } } }
  for _, row in ipairs(rows) do
    local state = state_dir('refuse-' .. row.name)
    local c = child({ env = { XDG_CACHE_HOME = dir('refuse-cache-' .. row.name) } })
    row.options.state_dir = state
    setup_child(c, row.options)
    rpc(c, 'vim.cmd("MediaGlanceOpen")')
    expect_rpc(c, '#notices == 1', 'open did not refuse the binary')
    local message = last_notice(c).message
    expect(
      message:find('binary is unavailable', 1, true)
        and message:find('MediaGlanceInstall', 1, true)
        and message:find('binary', 1, true),
      'notice lacks the install command or binary option'
    )
    expect(#registry_files(state) == 0 and rpc(c, 'return #browser_urls') == 0, 'a server started without a binary')
  end
end

-- @scenario specs/behaviours/editor-commands.feature: An operation that does not answer in time is abandoned
-- @scenario specs/behaviours/editor-commands.feature: A server not ready within 30 seconds is reported and shut down
local function test_unanswered_operations_are_abandoned()
  local ready = child({ env = { MG_FAKE_MODE = 'serve-hang' } })
  setup_child(ready, { binary = SERVER })
  rpc(ready, 'vim.cmd("MediaGlanceOpen")')
  local hanging_list = child({ env = { MG_FAKE_MODE = 'hang-list' } })
  setup_child(hanging_list, { binary = SERVER })
  rpc(hanging_list, 'vim.cmd("MediaGlanceList")')
  expect_rpc(hanging_list, '#notices == 1', 'the hung list subprocess was not abandoned', 20000)
  expect_notice_starts(hanging_list, 'media-glance.nvim: could not list servers', vim.log.levels.ERROR)
  expect(rpc(hanging_list, 'return picker == nil'), 'an abandoned list opened a picker')
  local hanging_stop = child({ env = { MG_FAKE_MODE = 'hang-stop', MG_FAKE_LIST = LIST_JSON } })
  setup_child(hanging_stop, { binary = SERVER })
  rpc(hanging_stop, 'vim.cmd("MediaGlanceClose")')
  expect_rpc(hanging_stop, 'picker ~= nil', 'the close picker did not open')
  keys(hanging_stop, '<CR>')
  expect_rpc(hanging_stop, '#notices == 1', 'the hung stop subprocess was not abandoned', 20000)
  expect_notice_starts(hanging_stop, 'media-glance.nvim: could not stop server', vim.log.levels.ERROR)
  expect_rpc(ready, '#notices == 1', 'the readiness wait was not abandoned', 40000)
  expect_notice(ready, 'media-glance.nvim: server was not ready within 30 seconds.', vim.log.levels.ERROR)
  expect(rpc(ready, 'return #browser_urls') == 0, 'an unready server opened a browser')
end

-- @scenario specs/behaviours/editor-commands.feature: A failing root callback is reported and no server starts
local function test_failing_root_callback_is_reported()
  local state = state_dir 'root-fail'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state }, 'o.root = function() error("callback broke") end')
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, '#notices == 1', 'the failing callback was not reported')
  expect_notice(c, 'media-glance.nvim: workspace root callback failed.', vim.log.levels.ERROR)
  expect(#registry_files(state) == 0, 'a server started after the callback failed')
end

-- @scenario specs/behaviours/editor-commands.feature: A workspace root that is missing is reported as unavailable
local function test_missing_workspace_root_is_reported()
  local state = state_dir 'root-missing'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state }, ('o.root = function() return %q end'):format(WS .. '/missing'))
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, '#notices == 1', 'the missing root was not reported')
  expect_notice(c, 'media-glance.nvim: workspace root is unavailable.', vim.log.levels.ERROR)
  expect(#registry_files(state) == 0, 'a server started for a missing root')
end

-- @scenario specs/behaviours/editor-commands.feature: A server that cannot be launched is reported
local function test_server_that_cannot_be_launched_is_reported()
  local broken = FIXTURE .. '/broken-interpreter'
  write(broken, { '#!/nonexistent-media-glance-interpreter' })
  assert(vim.uv.fs_chmod(broken, 493))
  local c = child({})
  setup_child(c, { binary = broken, state_dir = state_dir 'launch' })
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, '#notices >= 1', 'the unlaunchable binary was not reported')
  expect_notice_starts(c, 'media-glance.nvim: could not start the cached server.', vim.log.levels.ERROR)
end

-- @scenario specs/behaviours/editor-commands.feature: A server ready for another workspace or owner is shut down
local function test_server_ready_for_another_owner_is_shut_down()
  local c = child({ env = { MG_FAKE_MODE = 'serve-wrong', MG_FAKE_WRONG = WRONG_JSON } })
  setup_child(c, { binary = SERVER })
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, '#notices == 1', 'the mismatched server was not reported')
  expect_notice(c, 'media-glance.nvim: server readiness has a different workspace or owner.', vim.log.levels.ERROR)
  expect(rpc(c, 'return #browser_urls') == 0, 'a mismatched server opened a browser')
end

-- @scenario specs/behaviours/editor-commands.feature: An unexpected server exit is reported with its own error text
local function test_unexpected_exit_reports_own_text()
  local bind = child({ env = { MG_FAKE_MODE = 'exit-bind' } })
  setup_child(bind, { binary = SERVER })
  rpc(bind, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(bind, '#notices == 1', 'the bind failure was not reported')
  expect_notice(bind, 'media-glance.nvim: server exited: bind failed', vim.log.levels.ERROR)
  local plain = child({ env = { MG_FAKE_MODE = 'exit-plain' } })
  setup_child(plain, { binary = SERVER })
  rpc(plain, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(plain, '#notices == 1', 'the plain exit was not reported')
  expect_notice(plain, 'media-glance.nvim: server exited: status 3', vim.log.levels.ERROR)
end

-- @scenario specs/behaviours/editor-commands.feature: A browser that cannot open is reported with the reason
-- nvim 0.12 starts the opener by name: macOS always runs 'open', while Linux runs xdg-open only when it is on PATH.
-- With no opener on PATH, Linux reports that no handler was found, and macOS reports the failed start of 'open'. An
-- opener that is on PATH but cannot start is reported the same way on both platforms.
local function test_browser_failure_reported_with_reason()
  local darwin = vim.uv.os_uname().sysname == 'Darwin'
  local rows = {
    { path = REAL, reason = darwin and 'ENOENT' or 'vim.ui.open: no handler found' },
    { path = BAD_OPENER_PATH, reason = 'ENOENT' },
  }
  for index, row in ipairs(rows) do
    local c = child({ path = row.path })
    rpc(c, 'real_browser = true')
    setup_child(c, { binary = BUILD, state_dir = state_dir('browser-' .. index) })
    rpc(c, 'vim.cmd("MediaGlanceOpen")')
    expect_rpc(
      c,
      'vim.iter(notices):any(function(n) return n.message:find("could not open browser", 1, true) ~= nil end)',
      'no browser failure notice'
    )
    local notice = rpc(
      c,
      'for _, n in ipairs(notices) do if n.message:find("could not open browser", 1, true) then return n end end'
    )
    expect(
      notice.level == vim.log.levels.ERROR
        and notice.message:find('could not open browser: ', 1, true)
        and notice.message:find(row.reason, 1, true),
      'the browser failure lacks its reason: ' .. vim.inspect(notice)
    )
  end
end

-- @scenario specs/behaviours/editor-commands.feature: A failed or invalid server list is reported
local function test_failed_or_invalid_list_reported()
  local rows = {
    { mode = 'list-unreadable', notice = 'media-glance.nvim: could not list servers: registry unreadable' },
    { mode = 'list-invalid', notice = 'media-glance.nvim: server list contained an invalid record.' },
  }
  for _, row in ipairs(rows) do
    local c = child({ env = { MG_FAKE_MODE = row.mode } })
    setup_child(c, { binary = SERVER })
    rpc(c, 'vim.cmd("MediaGlanceList")')
    expect_rpc(c, '#notices == 1', 'the list failure was not reported')
    expect_notice(c, row.notice, vim.log.levels.ERROR)
    expect(rpc(c, 'return picker == nil'), 'a failed list reached a picker')
  end
end

-- @scenario specs/behaviours/editor-commands.feature: A failed stop is reported with its reason
local function test_failed_stop_reported_with_reason()
  local c = child({ env = { MG_FAKE_MODE = 'stop-refused', MG_FAKE_LIST = LIST_JSON } })
  setup_child(c, { binary = SERVER })
  rpc(c, 'vim.cmd("MediaGlanceClose")')
  expect_rpc(c, 'picker ~= nil', 'the close picker did not open')
  keys(c, '<CR>')
  expect_rpc(c, '#notices == 1', 'the refused stop was not reported')
  expect_notice(
    c,
    'media-glance.nvim: could not stop server: media viewer: refusing to stop unverified server',
    vim.log.levels.ERROR
  )
end

-- @scenario specs/behaviours/editor-commands.feature: The ownership pipe failure is reported only when both pipe steps fail
local function test_ownership_pipe_failure_rule()
  local state = state_dir 'pipe-close'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state })
  open_owned(c)
  rpc(c, 'vim.fn.chanclose = function() error("close failed") end')
  rpc(c, 'require("media-glance").shutdown()')
  wait_until(function()
    return #list(state) == 0
  end, 'the server did not stop after its pipe was sent stop')
  expect(rpc(c, 'return #notices') == 1, 'a failed close alone showed a notice')
  local both = child({})
  setup_child(both, { binary = BUILD, state_dir = state_dir 'pipe-both' })
  open_owned(both)
  rpc(
    both,
    'vim.fn.chansend = function() error("send failed") end; vim.fn.chanclose = function() error("close failed") end'
  )
  rpc(both, 'require("media-glance").shutdown()')
  expect_rpc(both, '#notices == 2', 'both pipe steps failing did not notify')
  expect_notice_starts(both, 'media-glance.nvim: could not close ownership pipe', vim.log.levels.ERROR)
end

-- @scenario specs/behaviours/installer.feature: Install fetches the v0.6.0 release for each supported platform
local function test_install_fetches_release_for_each_platform()
  local rows = {
    { sysname = 'Linux', machine = 'x86_64', asset = 'media-glance_v0.6.0_linux_amd64' },
    { sysname = 'Linux', machine = 'aarch64', asset = 'media-glance_v0.6.0_linux_arm64' },
    { sysname = 'Darwin', machine = 'arm64', asset = ASSET_DARWIN },
    { sysname = 'Darwin', machine = 'x86_64', asset = 'media-glance_v0.6.0_darwin_amd64' },
  }
  for _, row in ipairs(rows) do
    local env, root = install_env('platform-' .. row.asset)
    local c = child({ env = env, path = PATH_FULL })
    rpc(
      c,
      'local platform = ...; vim.uv.os_uname = function() return platform end',
      { { sysname = row.sysname, machine = row.machine } }
    )
    setup_child(c, {})
    local result = install(c)
    expect(
      result.path == installed_path(root) and result.failure == nil,
      'install failed for ' .. row.asset .. ': ' .. tostring(result.failure)
    )
    expect(
      has_line(log_lines(root), 'https://github.com/wahidyankf/media-glance/releases/download/v0.6.0/' .. row.asset),
      'wrong release asset for ' .. row.asset
    )
  end
end

-- @scenario specs/behaviours/installer.feature: Install downloads over HTTPS only with TLS 1.2 or later
-- @scenario specs/behaviours/editor-commands.feature: The installer uses sha256sum when shasum is not on the path
local function test_installer_uses_sha256sum_without_shasum()
  local env, root = install_env 'no-shasum'
  local c = child({ env = env, path = PATH_NO_SHASUM })
  rpc(c, 'vim.uv.os_uname = function() return { sysname = "Darwin", machine = "arm64" } end')
  setup_child(c, {})
  local result = install(c)
  expect(
    result.path == installed_path(root) and result.failure == nil,
    'the install did not go on to download: ' .. tostring(result.failure)
  )
  local lines = log_lines(root)
  expect(has_line(lines, '/sha256sum '), 'the sha256sum tool was not used for the checksum')
  expect(
    has_line(lines, 'https://github.com/wahidyankf/media-glance/releases/download/v0.6.0/' .. ASSET_DARWIN),
    'the release was not downloaded'
  )
end

-- @scenario specs/behaviours/installer.feature: Install fetches the binary and its checksum file from the release
local function test_install_requests_https_binary_and_checksum()
  local env, root = install_env 'requests'
  local c = child({ env = env, path = PATH_FULL })
  rpc(c, 'vim.uv.os_uname = function() return { sysname = "Darwin", machine = "arm64" } end')
  setup_child(c, {})
  expect(install(c).path ~= nil, 'install failed')
  local lines = log_lines(root)
  local base = 'https://github.com/wahidyankf/media-glance/releases/download/v0.6.0/'
  local requests = {}
  for _, line in ipairs(lines) do
    if line:find('https://', 1, true) then
      requests[#requests + 1] = line
    end
  end
  expect(#requests == 2, 'expected exactly the binary and its checksum to be requested')
  for _, line in ipairs(requests) do
    expect(
      line:find('--proto =https', 1, true) and line:find('--proto-redir =https', 1, true),
      'a request permits non-HTTPS protocols'
    )
    expect(line:find('--tlsv1.2', 1, true), 'a request does not require TLS 1.2 or later')
  end
  expect(has_line(lines, base .. ASSET_DARWIN), 'the binary was not requested')
  expect(has_line(lines, base .. ASSET_DARWIN .. '.sha256'), 'the checksum file was not requested')
end

-- @scenario specs/behaviours/installer.feature: Install accepts a checksum file holding one digest and the asset name
-- @scenario specs/behaviours/installer.feature: Install publishes a verified binary into the versioned cache
local function test_install_accepts_checksum_and_publishes_last()
  local env, root = install_env 'publish'
  local c = child({ env = env, path = PATH_FULL })
  setup_child(c, {})
  local result = install(c)
  expect(
    result.path == installed_path(root) and result.failure == nil,
    'a valid checksum was not accepted: ' .. tostring(result.failure)
  )
  local lines = log_lines(root)
  expect(has_line(lines, 'checksum unpublished'), 'the checksum ran after the binary was published')
  expect(has_line(lines, 'version unpublished'), 'the version probe ran after the binary was published')
  expect(not has_line(lines, 'version published'), 'the binary was published before the version probe')
  expect(vim.fn.filereadable(installed_path(root)) == 1, 'the verified binary was not published')
end

-- @scenario specs/behaviours/installer.feature: Install refuses a malformed checksum file
local function test_install_refuses_malformed_checksum_file()
  for _, form in ipairs({ 'two', 'short', 'other' }) do
    local env, root = install_env('malformed-' .. form, { MG_FAKE_CHECKSUM = form })
    local c = child({ env = env, path = PATH_FULL })
    setup_child(c, {})
    expect(install(c).path == nil, 'a ' .. form .. ' checksum file was accepted')
    expect_notice(c, 'media-glance.nvim: could not install: release checksum response is invalid', vim.log.levels.ERROR)
    expect(vim.fn.filereadable(installed_path(root)) == 0, 'a binary was published for a malformed checksum')
  end
end

-- @scenario specs/behaviours/installer.feature: Install refuses a binary whose SHA-256 does not match
local function test_install_refuses_wrong_sha256()
  local env, root = install_env('mismatch', { MG_FAKE_ACTUAL = string.rep('b', 64) })
  local c = child({ env = env, path = PATH_FULL })
  setup_child(c, {})
  expect(install(c).path == nil, 'a binary with the wrong digest was installed')
  expect_notice(c, 'media-glance.nvim: could not install: release checksum does not match', vim.log.levels.ERROR)
  expect(vim.fn.filereadable(installed_path(root)) == 0, 'a binary appeared in the cache')
end

-- @scenario specs/behaviours/installer.feature: Install refuses a binary that reports another version or protocol
local function test_install_refuses_other_version_or_protocol()
  for index, version_json in ipairs({ '{"version":"v0.5.0","protocol":1}', '{"version":"v0.6.0","protocol":2}' }) do
    local env, root = install_env('version-' .. index, { MG_FAKE_VERSION_JSON = version_json })
    local c = child({ env = env, path = PATH_FULL })
    setup_child(c, {})
    expect(install(c).path == nil, 'an incompatible binary was installed')
    expect_notice(
      c,
      'media-glance.nvim: could not install: release binary has an incompatible version or protocol',
      vim.log.levels.ERROR
    )
    expect(vim.fn.filereadable(installed_path(root)) == 0, 'an incompatible binary appeared in the cache')
  end
end

-- @scenario specs/behaviours/installer.feature: An install call returns the path or nil with the reason
local function test_install_call_returns_path_or_reason()
  local env, root = install_env 'returns'
  local c = child({ env = env, path = PATH_FULL })
  setup_child(c, {})
  local success = install(c)
  expect(
    success.path == installed_path(root) and success.failure == nil,
    'a passing install did not return the path alone'
  )
  local failing_env = install_env('returns-failing', { MG_FAKE_CURL_ERROR = 'HTTP failure' })
  local failing = child({ env = failing_env, path = PATH_FULL })
  setup_child(failing, {})
  local failed = install(failing)
  expect(
    failed.path == nil and type(failed.failure) == 'string' and failed.failure ~= '',
    'a failed download did not return a reason'
  )
end

-- @scenario specs/behaviours/installer.feature: Open list and close never download a missing binary
local function test_open_list_close_never_download()
  local env, root = install_env 'no-download'
  local c = child({ env = env, path = PATH_FULL })
  setup_child(c, {})
  for index, command in ipairs({ 'MediaGlanceOpen', 'MediaGlanceList', 'MediaGlanceClose' }) do
    rpc(c, ('vim.cmd("%s")'):format(command))
    expect_rpc(c, ('#notices == %d'):format(index), command .. ' did not report the missing binary')
    expect_notice_starts(c, 'media-glance.nvim: binary is unavailable', vim.log.levels.ERROR)
    expect(last_notice(c).message:find('MediaGlanceInstall', 1, true), command .. ' notice omits the install command')
  end
  expect(#log_lines(root) == 0, 'a missing binary started a download')
end

-- @scenario specs/behaviours/installer.feature: A second install is refused while the lock folder exists
local function test_second_install_refused_while_locked()
  local env, root = install_env 'locked'
  vim.fn.mkdir(root .. '/cache/nvim/media-glance/v0.6.0/install.lock', 'p')
  local c = child({ env = env, path = PATH_FULL })
  setup_child(c, {})
  expect(install(c).path == nil, 'a locked install proceeded')
  expect_notice_starts(
    c,
    'media-glance.nvim: could not install: installation is already locked or unavailable',
    vim.log.levels.ERROR
  )
  expect(#log_lines(root) == 0, 'a locked install started a download')
end

-- @scenario specs/behaviours/installer.feature: The lock folder is removed after a failed install
-- @scenario specs/behaviours/installer.feature: A failed download shows the error text from curl
local function test_lock_removed_and_curl_error_shown()
  local env, root = install_env('curl-404', { MG_FAKE_CURL_ERROR = 'The requested URL returned error 404' })
  local c = child({ env = env, path = PATH_FULL })
  setup_child(c, {})
  expect(install(c).path == nil, 'a 404 download succeeded')
  expect_notice(c, 'media-glance.nvim: could not install: The requested URL returned error 404', vim.log.levels.ERROR)
  expect(vim.fn.isdirectory(root .. '/cache/nvim/media-glance/v0.6.0/install.lock') == 0, 'the lock folder remained')
end

-- @scenario specs/behaviours/installer.feature: Each download or check step is abandoned after its time limit
local function test_install_steps_have_time_limits()
  local env, root = install_env 'limits'
  local c = child({ env = env, path = PATH_FULL })
  setup_child(c, {})
  install(c)
  local lines = log_lines(root)
  expect(has_line(lines, '--connect-timeout 10'), 'connect is not limited to 10 seconds')
  expect(has_line(lines, '--max-time 60'), 'download is not limited to 60 seconds')
  local version_env = install_env('limits-version', { MG_FAKE_VERSION_HANG = '1' })
  local version_child = child({ env = version_env, path = PATH_FULL })
  setup_child(version_child, {})
  local started = rpc(version_child, 'return vim.uv.hrtime()')
  expect(install(version_child).path == nil, 'a stalled version probe was not abandoned')
  local version_ms = (rpc(version_child, 'return vim.uv.hrtime()') - started) / 1e6
  expect(version_ms >= 4500 and version_ms < 9000, 'the version probe was not abandoned at 5 seconds: ' .. version_ms)
  local hash_env = install_env('limits-hash', { MG_FAKE_HASH_HANG = '1' })
  local hash_child = child({ env = hash_env, path = PATH_FULL })
  setup_child(hash_child, {})
  started = rpc(hash_child, 'return vim.uv.hrtime()')
  expect(install(hash_child).path == nil, 'a stalled checksum command was not abandoned')
  local hash_ms = (rpc(hash_child, 'return vim.uv.hrtime()') - started) / 1e6
  expect(hash_ms >= 9000 and hash_ms < 14000, 'the checksum command was not abandoned at 10 seconds: ' .. hash_ms)
end

-- @scenario specs/behaviours/installer.feature: A refused install reports the reason as could not install
local function test_refused_install_reports_reason()
  local rows = {
    { options = { cache_dir = 'relative/cache' }, path = PATH_FULL, reason = 'cache directory must be absolute' },
    {
      options = {},
      path = PATH_FULL,
      platform = { 'FreeBSD', 'amd64' },
      reason = 'unsupported platform: FreeBSD/amd64',
    },
    { options = {}, path = PATH_NO_CURL, reason = 'curl is required for explicit installation' },
    { options = {}, path = PATH_NO_SHA, reason = 'shasum or sha256sum is required to verify the release' },
  }
  for index, row in ipairs(rows) do
    local env, root = install_env('refused-' .. index)
    local c = child({ env = env, path = row.path })
    if row.platform then
      rpc(
        c,
        'local p = ...; vim.uv.os_uname = function() return { sysname = p[1], machine = p[2] } end',
        { row.platform }
      )
    end
    setup_child(c, row.options)
    expect(install(c).path == nil, 'a refused install returned a path')
    expect_notice(c, 'media-glance.nvim: could not install: ' .. row.reason, vim.log.levels.ERROR)
    expect(#log_lines(root) == 0, 'a refused install downloaded something')
  end
end

-- @scenario specs/behaviours/installer.feature: A failed chmod publish or lock cleanup is reported as could not install
local function test_failed_chmod_publish_or_cleanup()
  local rows = {
    {
      extra = { MG_FAKE_REMOVE_BINARY = '1' },
      prefix = 'media-glance.nvim: could not install: could not make binary executable',
    },
    { extra = {}, blocker = true, prefix = 'media-glance.nvim: could not install: could not publish binary' },
    {
      extra = { MG_FAKE_STUCK = '1' },
      prefix = 'media-glance.nvim: could not install: could not clean installation lock',
    },
  }
  for index, row in ipairs(rows) do
    local env, root = install_env('publish-' .. index, row.extra)
    if row.blocker then
      vim.fn.mkdir(installed_path(root) .. '/keep', 'p')
    end
    local c = child({ env = env, path = PATH_FULL })
    setup_child(c, {})
    expect(install(c).path == nil, 'a failing step reported success')
    expect_notice_starts(c, row.prefix, vim.log.levels.ERROR)
  end
end

-- The lifecycle scenarios share these helpers: a TCP connect that says whether a port accepts connections, a viewer
-- wrapper that records the real viewer's exit status, and a viewer wrapper that waits before it starts.
local function lifecycle_answers(port)
  local ok, channel = pcall(vim.fn.sockconnect, 'tcp', '127.0.0.1:' .. port, vim.empty_dict())
  if ok and channel > 0 then
    vim.fn.chanclose(channel)
    return true
  end
  return false
end

-- Runs the real viewer under a shell that records its exit status. The shell ignores TERM, because Neovim sends TERM
-- to its jobs as it exits, and the status must still be recorded for the exit trigger.
local function lifecycle_wrapper(name, status_file)
  local path = dir('wrapper-' .. name) .. '/media-glance'
  script(
    path,
    table.concat({
      '#!/bin/sh',
      "trap '' TERM",
      ('\'%s\' "$@"'):format(BUILD),
      'status=$?',
      ("printf '%%s\\n' \"$status\" > '%s'"):format(status_file),
      'exit $status',
    }, '\n')
  )
  return path
end

-- @scenario specs/behaviours/server-lifecycle.feature: Opening twice in one session reuses the same server
local function test_lifecycle_opening_twice_reuses_the_server()
  local state = state_dir 'lifecycle-twice'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state })
  open_owned(c)
  local first = list(state)
  expect(#first == 1, 'the first open did not start exactly one server')
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, '#browser_urls >= 2', 'the second open did not reach the viewer')
  local second = list(state)
  expect(#second == 1 and second[1].instance == first[1].instance, 'the second open started another server')
  expect(second[1].port == first[1].port, 'the second open moved the server to another port')
  expect(lifecycle_answers(second[1].port), 'the server no longer answers on its port')
  expect(rpc(c, 'return browser_urls[1] == browser_urls[2]'), 'the two opens sent the browser to different addresses')
end

-- @scenario specs/behaviours/server-lifecycle.feature: Reopening while starting keeps the newest saved file
local function test_lifecycle_reopening_while_starting_keeps_newest_file()
  local state = state_dir 'lifecycle-reopen'
  local delayed = dir 'delayed-viewer' .. '/media-glance'
  script(delayed, table.concat({ '#!/bin/sh', 'sleep 1', ('exec \'%s\' "$@"'):format(BUILD) }, '\n'))
  local c = child({})
  setup_child(c, { binary = delayed, state_dir = state })
  rpc(c, ('vim.cmd("edit " .. vim.fn.fnameescape(%s))'):format(vim.inspect(WS .. '/README.md')))
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  rpc(c, ('vim.cmd("edit " .. vim.fn.fnameescape(%s))'):format(vim.inspect(WS .. '/docs/notes.md')))
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect(rpc(c, 'return #browser_urls') == 0, 'a browser opened before the server was ready')
  expect_rpc(c, '#browser_urls >= 1', 'the browser did not open once the server was ready')
  expect(rpc(c, 'return #browser_urls') == 1, 'the browser opened more than once')
  local url = rpc(c, 'return browser_urls[1]')
  expect(url:find('?file=docs%2Fnotes.md', 1, true), 'the browser did not get the newest saved file: ' .. url)
end

-- @scenario specs/behaviours/server-lifecycle.feature: The browser opens the saved file once the server is ready
local function test_lifecycle_browser_opens_the_saved_file()
  local state = state_dir 'lifecycle-browser'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state })
  rpc(c, ('vim.cmd("edit " .. vim.fn.fnameescape(%s))'):format(vim.inspect(WS .. '/docs/notes.md')))
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  expect_rpc(c, '#browser_urls >= 1', 'the browser was not opened once the server was ready')
  local servers = list(state)
  expect(#servers == 1, 'the browser opened without a running server')
  local url = rpc(c, 'return browser_urls[1]')
  local base = servers[1].url:gsub('%?.*$', '')
  expect(url == base .. '?file=docs%2Fnotes.md', 'the browser did not get the saved file: ' .. url)
end

-- @scenario specs/behaviours/server-lifecycle.feature: Shutdown and Neovim exit stop only this session's server
local function test_lifecycle_shutdown_and_exit_stop_only_this_session()
  local triggers = {
    { name = 'shutdown', code = 'require("media-glance").shutdown()' },
    { name = 'exit', code = 'vim.cmd("qall")' },
  }
  for _, trigger in ipairs(triggers) do
    local state = state_dir('lifecycle-' .. trigger.name)
    local status = dir('lifecycle-' .. trigger.name) .. '/exit-status'
    local this = child({})
    setup_child(this, { binary = lifecycle_wrapper(trigger.name, status), state_dir = state })
    open_owned(this)
    local other = child({})
    setup_child(other, { binary = BUILD, state_dir = state })
    open_owned(other)
    expect(#list(state) == 2, 'the two sessions did not each run a server')
    local own_pid = rpc(this, 'return vim.fn.getpid()')
    local own, theirs
    for _, server in ipairs(list(state)) do
      if server.ownerPid == own_pid then
        own = server
      else
        theirs = server
      end
    end
    expect(own and theirs, 'a session did not own its server')
    if trigger.name == 'exit' then
      vim.rpcnotify(this.channel, 'nvim_exec_lua', trigger.code, {})
      expect(vim.fn.jobwait({ this.job }, 8000)[1] == 0, 'the session did not exit normally')
    else
      rpc(this, trigger.code)
    end
    wait_until(function()
      return #list(state) == 1
    end, "this session's server did not stop")
    expect(list(state)[1].instance == theirs.instance, "the other session's server was stopped")
    wait_until(function()
      return not lifecycle_answers(own.port)
    end, "this session's server still answers on its port")
    expect(lifecycle_answers(theirs.port), "the other session's server no longer answers")
    -- The viewer closes its idle listener connections before it exits, so allow a longer bound here.
    wait_until(function()
      return vim.fn.filereadable(status) == 1
    end, 'the viewer exit status was not recorded for ' .. trigger.name, 30000)
    expect(vim.fn.readfile(status)[1] == '0', 'the viewer did not exit with status 0')
  end
end

-- @scenario specs/behaviours/server-lifecycle.feature: Opening while the server is stopping asks the user to open again
local function test_lifecycle_opening_while_stopping_asks_to_open_again()
  local state = state_dir 'lifecycle-stopping'
  local c = child({})
  setup_child(c, { binary = BUILD, state_dir = state })
  open_owned(c)
  local running = list(state)[1]
  -- Both calls run in one Neovim callback, so the stopping server cannot exit between them.
  local serve_jobs = rpc(
    c,
    [[
    local media = require 'media-glance'
    media.shutdown()
    media.open()
    local count = 0
    for _, chan in ipairs(vim.api.nvim_list_chans()) do
      if chan.argv and chan.argv[2] == 'serve' then
        count = count + 1
      end
    end
    return count
  ]]
  )
  expect(serve_jobs == 1, 'opening while stopping started another server')
  expect_notice(c, 'media-glance.nvim is stopping; open again after it exits.', vim.log.levels.WARN)
  wait_until(function()
    return #list(state) == 0
  end, 'the stopping server did not stop')
  expect(not lifecycle_answers(running.port), 'the stopped server still answers on its port')
end

-- @scenario specs/behaviours/server-lifecycle.feature: Shutdown and Neovim exit stop only this session's server
-- A viewer that takes a moment to stop. It records any TERM that arrives before it finishes stopping.
local function test_lifecycle_exit_lets_the_server_finish_stopping()
  local events = dir 'slow-stop' .. '/events'
  local slow = dir 'slow-viewer' .. '/media-glance'
  script(
    slow,
    table.concat({
      '#!/bin/sh',
      ("trap 'echo term >> %s; exit 143' TERM"):format(events),
      ('echo started >> %s'):format(events),
      'while read -r line; do [ "$line" = stop ] && break; done',
      'sleep 1',
      ('echo stopped >> %s'):format(events),
    }, '\n')
  )
  local c = child({})
  setup_child(c, { binary = slow, state_dir = state_dir 'lifecycle-slow-stop' })
  rpc(c, 'vim.cmd("MediaGlanceOpen")')
  wait_until(function()
    return vim.fn.filereadable(events) == 1
  end, 'the slow viewer did not start')
  vim.rpcnotify(c.channel, 'nvim_exec_lua', 'vim.cmd("qall")', {})
  expect(vim.fn.jobwait({ c.job }, 8000)[1] == 0, 'the session did not exit normally')
  local recorded = vim.fn.readfile(events)
  expect(
    vim.deep_equal(recorded, { 'started', 'stopped' }),
    'Neovim exit interrupted the server while it was stopping: ' .. table.concat(recorded, ' ')
  )
end

local tests = {
  test_setup_commands_and_keymaps,
  test_picker_prompts_order_and_rows,
  test_copy_enter_register_and_no_lifecycle,
  test_closing_chosen_server_reports_success,
  test_telescope_escape_in_both_modes,
  test_list_without_servers_says_so,
  test_root_callback_chooses_workspace,
  test_default_root_is_global_cwd,
  test_reopen_does_not_call_root_callback,
  test_registry_defaults_to_state_folder,
  test_sessions_share_servers_only_through_state_directory,
  test_install_cache_and_binary_option,
  test_second_setup_replaces_earlier_options,
  test_port_option_has_no_effect,
  test_environment_variables_change_nothing,
  test_open_refuses_missing_or_non_executable_binary,
  test_unanswered_operations_are_abandoned,
  test_failing_root_callback_is_reported,
  test_missing_workspace_root_is_reported,
  test_server_that_cannot_be_launched_is_reported,
  test_server_ready_for_another_owner_is_shut_down,
  test_unexpected_exit_reports_own_text,
  test_browser_failure_reported_with_reason,
  test_failed_or_invalid_list_reported,
  test_failed_stop_reported_with_reason,
  test_ownership_pipe_failure_rule,
  test_install_fetches_release_for_each_platform,
  test_install_requests_https_binary_and_checksum,
  test_installer_uses_sha256sum_without_shasum,
  test_install_accepts_checksum_and_publishes_last,
  test_install_refuses_malformed_checksum_file,
  test_install_refuses_wrong_sha256,
  test_install_refuses_other_version_or_protocol,
  test_install_call_returns_path_or_reason,
  test_open_list_close_never_download,
  test_second_install_refused_while_locked,
  test_lock_removed_and_curl_error_shown,
  test_install_steps_have_time_limits,
  test_refused_install_reports_reason,
  test_failed_chmod_publish_or_cleanup,
  test_lifecycle_opening_twice_reuses_the_server,
  test_lifecycle_reopening_while_starting_keeps_newest_file,
  test_lifecycle_browser_opens_the_saved_file,
  test_lifecycle_shutdown_and_exit_stop_only_this_session,
  test_lifecycle_exit_lets_the_server_finish_stopping,
  test_lifecycle_opening_while_stopping_asks_to_open_again,
}

local ok, failure = xpcall(function()
  for _, test in ipairs(tests) do
    local test_ok, test_failure = xpcall(test, debug.traceback)
    if not test_ok then
      failures[#failures + 1] = test_failure
    end
  end
end, debug.traceback)
for _, c in ipairs(children) do
  pcall(vim.fn.jobstop, c.job)
  vim.fn.jobwait({ c.job }, 5000)
end
for _, state in ipairs(state_dirs) do
  local listed, servers = pcall(list, state)
  for _, server in ipairs(listed and servers or {}) do
    vim.system({ BUILD, 'stop', '--state-dir', state, '--instance', server.instance }, { text = true }):wait(10000)
  end
end
vim.system({ 'chmod', '-R', 'u+w', FIXTURE }):wait()
vim.fn.delete(FIXTURE, 'rf')
if SOCKETS ~= FIXTURE then
  vim.fn.delete(SOCKETS, 'rf')
end
if not ok then
  failures[#failures + 1] = failure
end
assert(#failures == 0, table.concat(failures, '\n'))
print 'media-glance behaviour real Neovim scenarios: OK'
