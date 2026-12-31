#!/bin/sh

set -eu

# Usage: test.sh [--drop-db] [server number]
# --drop-db: don't create an empty database after having dropped the existing one

dropDB () {
  # The server has just been stopped by its test: don't fail if PostgreSQL has not closed its connections yet
  dropdb --if-exists --force "peertube_test$1" 2>&1
}

recreateDB () {
  dbname="peertube_test$1"

  dropdb --if-exists "$dbname" 2>&1

  createdb -O peertube "$dbname"
  psql -c "CREATE EXTENSION pg_trgm;" "$dbname" &
  psql -c "CREATE EXTENSION unaccent;" "$dbname" &
}

removeFiles () {
  rm -rf "./test$1" "./config/local-test.json" "./config/local-test-$1.json" ~/.config/PeerTube/CLI-$1
}

dropRedis () {
  port=$((9000+$1))
  host="127.0.0.1"

  redis-cli -h "$host" KEYS "bull-127.0.0.1:$port*" | grep -v empty | xargs -r redis-cli -h "$host" DEL
  redis-cli -h "$host" KEYS "redis-127.0.0.1:$port*" | grep -v empty | xargs -r redis-cli -h "$host" DEL
  redis-cli -h "$host" KEYS "*redis-127.0.0.1:$port-" | grep -v empty | xargs -r redis-cli -h "$host" DEL
}

resetDB="recreateDB"

if [ "${1:-}" = "--drop-db" ]; then
  resetDB="dropDB"
  shift
fi

seq=$(seq 1 6)

if [ ! -z ${1+x} ]; then
  seq=$1
fi


for i in $seq; do
  "$resetDB" "$i" &
  dropRedis "$i" &
  removeFiles "$i" &
done

wait
