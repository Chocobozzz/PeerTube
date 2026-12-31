-- Count a login attempt as a failure before checking it, only if the account is not locked
--
-- KEYS[1] failures of the user, per IP
--
-- ARGV[1] IP field
-- ARGV[2] failures that lock the account
-- ARGV[3] max failures of a single IP taken into account
-- ARGV[4] expiration in milliseconds
--
-- Returns the total failures including this attempt, or -1 if the account is locked

local maxFailures = tonumber(ARGV[2])
local maxPerIP = tonumber(ARGV[3])

local function getTotal()
  local total = 0

  for _, value in ipairs(redis.call('HVALS', KEYS[1])) do
    total = total + math.min(tonumber(value), maxPerIP)
  end

  return total
end

if getTotal() >= maxFailures then return -1 end

redis.call('HINCRBY', KEYS[1], ARGV[1], 1)
redis.call('PEXPIRE', KEYS[1], ARGV[4])

return getTotal()
