#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(WatchtowerWatchRelay, RCTEventEmitter)
RCT_EXTERN_METHOD(watchStart:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(watchConfig:(NSString *)json)
@end
