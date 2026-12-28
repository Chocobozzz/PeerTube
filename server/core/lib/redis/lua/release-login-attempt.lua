-- Remove a reserved login attempt that is not a failure
--
-- KEYS[1] failures of the user, per IP
--
-- ARGV[1] IP field

local failures = tonumber(redis.call('HGET', KEYS[1], ARGV[1]))

-- Failures may have expired or been reset by another login in the meantime
if failures == nil then return 0 end

if failures <= 1 then return redis.call('HDEL', KEYS[1], ARGV[1]) end

redis.call('HINCRBY', KEYS[1], ARGV[1], -1)

return 1
