package com.seazn.capture.engine.endpoints

import io.github.thibaultbee.streampack.core.pipelines.IDispatcherProvider
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers

/**
 * StreamPack's provider with `io` and `default` replaced; `RtmpEndpointFactory` reads `default` and `io` only. `default`
 * is the RTMP endpoint's scope, and its FLV-tag loop runs there (3.2.1, javap: `RtmpEndpoint$1`, `RtmpClient.write` per
 * tag): never the streamer's `default`, the looper both codecs' events arrive on (N66, review I2), but the pool it ran on
 * before N66.
 */
class RtmpDispatcherProvider(base: IDispatcherProvider, override val io: CoroutineDispatcher) : IDispatcherProvider by base {
  override val default: CoroutineDispatcher = Dispatchers.Default
}
