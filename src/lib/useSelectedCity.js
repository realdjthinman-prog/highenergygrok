import { useSyncExternalStore } from 'react'
import { cityStore, DEFAULT_CITY } from './selectedCityStore.js'

const getServerSnapshot = () => DEFAULT_CITY

// Shared city choice for the whole site: [city, setCity].
export function useSelectedCity() {
  const city = useSyncExternalStore(cityStore.subscribe, cityStore.getSnapshot, getServerSnapshot)
  return [city, cityStore.set]
}

export default useSelectedCity
