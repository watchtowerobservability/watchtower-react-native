import Foundation
import React
#if os(iOS)
import WatchConnectivity
#endif

/// Phone end of the Apple Watch relay (docs/product/sdk/watch-relay.md). A batch the watch queued with `transferUserInfo`
/// (`wt_batch`: the JSON) becomes a `WatchtowerWatchBatch` event; the phone's consent and release go to the watch as the
/// application context (`wt_cfg`). tvOS has no WatchConnectivity: the class exists there so the module registers, and does nothing.
@objc(WatchtowerWatchRelay)
final class WatchtowerWatchRelay: RCTEventEmitter {
    override static func requiresMainQueueSetup() -> Bool { false }
    override func supportedEvents() -> [String]! { ["WatchtowerWatchBatch"] }

    #if os(iOS)
    private var listening = false
    private var session: WCSession? { WCSession.isSupported() ? WCSession.default : nil }
    private var pendingConfig: String?

    override func startObserving() { listening = true }
    override func stopObserving() { listening = false }

    /// Activates the session after JS attached its listener; batches parked by the system arrive through the delegate.
    @objc func watchStart(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
        if let s = session { s.delegate = self; s.activate() }
        resolve([])
    }

    @objc func watchConfig(_ json: String) {
        pendingConfig = json
        pushConfig()
    }

    private func pushConfig() {
        guard let s = session, s.activationState == .activated, let json = pendingConfig else { return }
        try? s.updateApplicationContext(["wt_cfg": json])
    }

    fileprivate func deliver(_ info: [String: Any]) {
        guard listening, let json = info["wt_batch"] as? String else { return }
        sendEvent(withName: "WatchtowerWatchBatch", body: json)
    }
    #else
    @objc func watchStart(_ resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) { resolve([]) }
    @objc func watchConfig(_: String) {}
    #endif
}

#if os(iOS)
extension WatchtowerWatchRelay: WCSessionDelegate {
    func session(_ session: WCSession, activationDidCompleteWith _: WCSessionActivationState, error _: Error?) { pushConfig() }
    func sessionDidBecomeInactive(_: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) { session.activate() }
    func session(_: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) { deliver(userInfo) }
    func session(_: WCSession, didReceiveMessage message: [String: Any]) { deliver(message) }
}
#endif
