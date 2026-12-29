// Whether core's events arrive right now. Apart from the connection: that one stands while the stream is retried.
import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

export const streamSlice = createSlice({
  name: 'coreStream',
  initialState: { live: false },
  reducers: {
    streamLiveChanged: (state, action: PayloadAction<boolean>) => {
      state.live = action.payload
    }
  }
})

export const { streamLiveChanged } = streamSlice.actions

export function selectStreamLive(state: { coreStream: { live: boolean } }): boolean {
  return state.coreStream.live
}
