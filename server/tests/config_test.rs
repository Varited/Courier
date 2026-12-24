use courier_server::config::resolve_port;

#[test]
fn resolve_port_prefers_server_port_then_render_port_then_default() {
    assert_eq!(resolve_port(Some("9090"), Some("10000")), 9090);
    assert_eq!(resolve_port(None, Some("10000")), 10000);
    assert_eq!(resolve_port(Some(""), Some("10000")), 10000);
    assert_eq!(resolve_port(Some("invalid"), Some("10000")), 10000);
    assert_eq!(resolve_port(Some("0"), Some("10000")), 10000);
    assert_eq!(resolve_port(None, None), 8080);
    assert_eq!(resolve_port(Some("  "), Some("not-a-port")), 8080);
}
