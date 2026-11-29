-- Chooses the directory for a test's Unix listener sockets. A socket path holds at most 104 bytes on macOS and 108 on
-- Linux, and a fixture under a long TMPDIR, such as a macOS /var/folders path, can exceed that. The sockets then go in a
-- short directory under /tmp, which the caller removes with the fixture.
return function(fixture)
  -- The longest socket name a fixture creates is 'child-N.sock', with a one-digit N here, plus its slash.
  if #fixture + 16 <= 100 then
    return fixture
  end
  local short = ('/tmp/mg-sock-%d-%s'):format(vim.fn.getpid(), tostring(vim.uv.hrtime()))
  vim.fn.mkdir(short, 'p')
  return short
end
