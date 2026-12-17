import { coreApi } from '@app/core/coreApi'
import { enqueueConfigWrite, type ConfigSectionWriter } from '@app/core/configWrite'
import type { CatalogSettings, GetConfigCatalogApiResponse } from '@app/core/generated'
import type { AppDispatch, RootState } from '@app/store/store'

const catalogSection: ConfigSectionWriter<CatalogSettings, GetConfigCatalogApiResponse> = {
  name: 'catalog',
  cached: (getState) => coreApi.endpoints.getConfigCatalog.select()(getState()).data,
  read: (dispatch) =>
    dispatch(coreApi.endpoints.getConfigCatalog.initiate(undefined, { subscribe: false })).unwrap(),
  remember: async (dispatch, entry) => {
    await dispatch(coreApi.util.upsertQueryData('getConfigCatalog', undefined, entry))
  },
  put: (dispatch, body) =>
    dispatch(coreApi.endpoints.putConfigCatalog.initiate({ body }, { track: false })).unwrap()
}

/** Saves whether core checks daily for a newer list of suggested models. */
export function updateCatalogSettings(
  change: Partial<CatalogSettings>
): (dispatch: AppDispatch, getState: () => RootState) => Promise<void> {
  return (dispatch, getState) => enqueueConfigWrite(catalogSection, change, dispatch, getState)
}
