import { coreApi } from '@app/core/coreApi'
import { enqueueConfigWrite, type ConfigSectionWriter } from '@app/core/configWrite'
import type { GetConfigApiApiResponse, LocalApiSettings } from '@app/core/generated'
import type { AppDispatch, RootState } from '@app/store/store'

const apiSection: ConfigSectionWriter<LocalApiSettings, GetConfigApiApiResponse> = {
  name: 'api',
  cached: (getState) => coreApi.endpoints.getConfigApi.select()(getState()).data,
  read: (dispatch) =>
    dispatch(coreApi.endpoints.getConfigApi.initiate(undefined, { subscribe: false })).unwrap(),
  remember: async (dispatch, entry) => {
    await dispatch(coreApi.util.upsertQueryData('getConfigApi', undefined, entry))
  },
  put: (dispatch, body) =>
    dispatch(coreApi.endpoints.putConfigApi.initiate({ body }, { track: false })).unwrap()
}

/** Saves whether the local API is on and its port; what the change leaves out stays as core has it. */
export function updateLocalApiSettings(
  change: Partial<LocalApiSettings>
): (dispatch: AppDispatch, getState: () => RootState) => Promise<void> {
  return (dispatch, getState) => enqueueConfigWrite(apiSection, change, dispatch, getState)
}
