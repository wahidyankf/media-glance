-- In-memory stand-ins for the file-system, host, and scheduler calls the plugin makes. A spec calls install to
-- replace them and restore to put the real functions back. Nothing here reads or writes the real disk, clock,
-- environment, or processes.
local Host = {}
Host.__index = Host

local directory_kind, file_kind = 'directory', 'file'

local function parent_of(path)
  local parent = path:match '^(.*)/[^/]+$'
  if parent == '' then
    return '/'
  end
  return parent
end

local function resolve(path)
  local names = {}
  for name in path:gmatch '[^%.]+' do
    names[#names + 1] = name
  end
  local key = table.remove(names)
  local owner = _G
  for _, name in ipairs(names) do
    owner = owner[name]
  end
  return owner, key
end

function Host:kind(path)
  local node = self.nodes[path]
  return node and node.kind
end

function Host:make_dirs(path)
  local current = ''
  for name in path:gmatch '[^/]+' do
    current = current .. '/' .. name
    local node = self.nodes[current]
    if not node then
      self.nodes[current] = { kind = directory_kind, mode = 493 }
    elseif node.kind ~= directory_kind then
      return 0
    end
  end
  return 1
end

function Host:make_dir(path, mode)
  if self.nodes[path] then
    return nil, 'EEXIST: file already exists: ' .. path
  end
  if self:kind(parent_of(path)) ~= directory_kind then
    return nil, 'ENOENT: no such file or directory: ' .. path
  end
  self.nodes[path] = { kind = directory_kind, mode = mode }
  return true
end

function Host:write_lines(path, lines)
  if self:kind(parent_of(path)) ~= directory_kind then
    error('E482: cannot create ' .. path, 0)
  end
  self.nodes[path] = { kind = file_kind, mode = 420, text = table.concat(lines, '\n') .. '\n' }
  return 0
end

function Host:read_lines(path)
  local node = self.nodes[path]
  if not node or node.kind ~= file_kind then
    error('E484: cannot open file ' .. path, 0)
  end
  local lines = {}
  for line in node.text:gmatch '([^\n]*)\n' do
    lines[#lines + 1] = line
  end
  return lines
end

function Host:remove(path, flags)
  local node = self.nodes[path]
  if not node then
    return -1
  end
  if node.kind == file_kind then
    self.nodes[path] = nil
    return 0
  end
  if not (flags or ''):find('r', 1, true) then
    return -1
  end
  local prefix = path .. '/'
  for key in pairs(self.nodes) do
    if key == path or key:sub(1, #prefix) == prefix then
      self.nodes[key] = nil
    end
  end
  return 0
end

function Host:stat(path)
  local node = self.nodes[path]
  if node then
    return { type = node.kind, mode = node.mode }
  end
  return nil
end

function Host:real_path(path)
  if self.nodes[path] then
    return path
  end
  return nil
end

function Host:chmod(path, mode)
  local node = self.nodes[path]
  if not node then
    return nil, 'ENOENT: no such file or directory: ' .. path
  end
  node.mode = mode
  return true
end

function Host:rename(from, to)
  local node = self.nodes[from]
  if not node then
    return nil, 'ENOENT: no such file or directory: ' .. from
  end
  if self:kind(parent_of(to)) ~= directory_kind then
    return nil, 'ENOENT: no such file or directory: ' .. to
  end
  self.nodes[to] = node
  self.nodes[from] = nil
  return true
end

function Host:executable(name)
  if self.executables[name] ~= nil then
    return self.executables[name] and 1 or 0
  end
  local node = self.nodes[name]
  if node and node.kind == file_kind and math.floor(node.mode / 64) % 2 == 1 then
    return 1
  end
  return 0
end

function Host:uname()
  return self.platform
end

-- Runs every callback queued by vim.schedule, in order, including those queued while running.
function Host:flush()
  while #self.queued > 0 do
    table.remove(self.queued, 1)()
  end
end

-- Makes the current buffer a scratch buffer named path. Nothing is read from or written to the disk.
function Host:edit(path)
  local buffer
  for _, candidate in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_get_name(candidate) == path then
      buffer = candidate
    end
  end
  if not buffer then
    buffer = vim.api.nvim_create_buf(true, true)
    vim.api.nvim_buf_set_name(buffer, path)
  end
  vim.api.nvim_set_current_buf(buffer)
  return buffer
end

-- Records the real function the first time a path is replaced, so restore can put it back.
function Host:override(path, stub)
  local owner, key = resolve(path)
  if not self.seen[path] then
    self.seen[path] = true
    self.saved[#self.saved + 1] = { owner = owner, key = key, original = owner[key] }
  end
  owner[key] = stub
end

function Host:install()
  local stubs = {
    ['vim.api.nvim_set_current_dir'] = function(directory)
      assert(self:kind(directory) == directory_kind, 'no such directory: ' .. directory)
      self.cwd = directory
    end,
    ['vim.fn.getcwd'] = function()
      return self.cwd
    end,
    ['vim.fn.getpid'] = function()
      return self.pid
    end,
    ['vim.fn.stdpath'] = function(what)
      return '/memory/' .. what
    end,
    ['vim.fn.executable'] = function(name)
      return self:executable(name)
    end,
    ['vim.fn.mkdir'] = function(path, flags)
      assert(flags == 'p', 'the memory host creates directories only with p')
      return self:make_dirs(path)
    end,
    ['vim.fn.readfile'] = function(path)
      return self:read_lines(path)
    end,
    ['vim.fn.delete'] = function(path, flags)
      return self:remove(path, flags)
    end,
    ['vim.uv.fs_stat'] = function(path)
      return self:stat(path)
    end,
    ['vim.uv.fs_realpath'] = function(path)
      return self:real_path(path)
    end,
    ['vim.uv.fs_mkdir'] = function(path, mode)
      return self:make_dir(path, mode)
    end,
    ['vim.uv.fs_chmod'] = function(path, mode)
      return self:chmod(path, mode)
    end,
    ['vim.uv.fs_rename'] = function(from, to)
      return self:rename(from, to)
    end,
    ['vim.uv.os_uname'] = function()
      return self:uname()
    end,
    ['vim.schedule'] = function(callback)
      self.queued[#self.queued + 1] = callback
    end,
  }
  for path, stub in pairs(stubs) do
    self:override(path, stub)
  end
end

function Host:restore()
  for index = #self.saved, 1, -1 do
    local entry = self.saved[index]
    entry.owner[entry.key] = entry.original
  end
  self.saved, self.seen = {}, {}
end

local M = {}

-- A fresh, empty file system with its own working directory, executables, platform, and process ID.
function M.new()
  return setmetatable({
    nodes = { ['/'] = { kind = directory_kind, mode = 493 } },
    cwd = '/',
    executables = {},
    platform = { sysname = 'Linux', machine = 'x86_64' },
    pid = 4242,
    queued = {},
    saved = {},
    seen = {},
  }, Host)
end

return M
