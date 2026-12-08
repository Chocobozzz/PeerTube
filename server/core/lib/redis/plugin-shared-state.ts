import { deleteKey, deleteKeysStartingWith, getValue, setValue } from './redis-client.js'

export function getPluginSharedValue (npmName: string, key: string) {
  return getValue(buildPluginSharedStateKey(npmName, key))
}

export function setPluginSharedValue (npmName: string, key: string, value: string, ttlMs?: number) {
  return setValue(buildPluginSharedStateKey(npmName, key), value, ttlMs)
}

export async function deletePluginSharedValue (npmName: string, key: string) {
  await deleteKey(buildPluginSharedStateKey(npmName, key))
}

export function deletePluginSharedValues (npmName: string) {
  return deleteKeysStartingWith(buildPluginSharedStateKeyPrefix(npmName))
}

// Locks have their own namespace
export function buildPluginSharedLockKey (npmName: string, key: string) {
  return buildPluginSharedStateKey(npmName, key)
}

// ---------------------------------------------------------------------------

// npm names cannot contain ':', so a plugin prefix cannot match the keys of another plugin
function buildPluginSharedStateKeyPrefix (npmName: string) {
  return 'plugin-shared-state:' + npmName + ':'
}

function buildPluginSharedStateKey (npmName: string, key: string) {
  return buildPluginSharedStateKeyPrefix(npmName) + key
}
