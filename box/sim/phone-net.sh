#!/usr/bin/env bash
# Simulated phones for testing the Linux box without Wi-Fi hardware: each is
# a network namespace ("phone", "phone2", ... "phoneN") on its own virtual
# cable into a bridge, mn-gw (10.42.0.1), which stands in for the box's Wi-Fi
# and is NATed out of the uplink. openNDS guards mn-gw exactly as it would
# guard a Wi-Fi interface. Like real phones, they get their addresses from the
# box's DHCP (openNDS admits no other kind of client); dhclient keeps asking
# until the box is up.
#
#   sudo box/sim/phone-net.sh up [N]  # N phones (default 1); 60 min auto-teardown
#   sudo box/sim/phone-net.sh down    # remove everything it created
#   sudo box/sim/phone-net.sh uplink down|up   # the box's uplink fails / recovers
#   sudo box/sim/phone-net.sh renew   # push the auto-teardown 60 min out again
#   sudo ip netns exec phone2 curl ... # act as phone 2
#
# Touches only mn-gw, the phone namespaces and its own nft table; never the
# uplink's own rules or SSH.
set -euo pipefail

UPLINK=${UPLINK:-$(ip -4 route show default | awk '{print $5; exit}')}
GW=10.42.0.1

ns() { [ "$1" = 1 ] && echo phone || echo "phone$1"; }
# AppArmor's dhclient profile allows these paths.
pidf() { echo "/run/dhclient-meternet-$(ns "$1").pid"; }
leasef() { echo "/var/lib/dhcp/dhclient-meternet-$(ns "$1").leases"; }

up() {
  local n=${1:-1}
  [[ "$n" =~ ^[0-9]+$ ]] && [ "$n" -ge 1 ] && [ "$n" -le 20 ] || { echo "phones: 1-20" >&2; exit 1; }
  ip link add mn-gw type bridge
  ip addr add "$GW/24" dev mn-gw
  ip link set mn-gw up
  for i in $(seq 1 "$n"); do
    local p; p=$(ns "$i")
    ip netns add "$p"
    ip link add "mn-pb$i" type veth peer name "mn-ph$i"
    ip link set "mn-pb$i" master mn-gw
    ip link set "mn-pb$i" up
    ip link set "mn-ph$i" netns "$p"
    # The same name inside every phone, so scripts read one path.
    ip netns exec "$p" ip link set "mn-ph$i" name mn-phone
    ip netns exec "$p" ip link set mn-phone up
    ip netns exec "$p" ip link set lo up
    # The phone's own resolv.conf (ip netns exec bind-mounts it over
    # /etc/resolv.conf). dhclient writes the box's DNS into it.
    mkdir -p "/etc/netns/$p"
    echo "nameserver $GW" > "/etc/netns/$p/resolv.conf"
  done

  sysctl -qw net.ipv4.ip_forward=1
  nft add table ip meternet_sim
  nft add chain ip meternet_sim post '{ type nat hook postrouting priority 100; }'
  nft add rule ip meternet_sim post ip saddr 10.42.0.0/24 oifname "$UPLINK" masquerade
  # Docker sets the forward policy to DROP; let mn-gw traffic reach openNDS,
  # whose own rules then decide (paid or not).
  if iptables -L DOCKER-USER >/dev/null 2>&1; then
    iptables -I DOCKER-USER -i mn-gw -j ACCEPT
    iptables -I DOCKER-USER -o mn-gw -j ACCEPT
  fi
  # A host firewall (ufw) would drop the phones' packets to the box before
  # openNDS's own rules see them. openNDS already limits what phones may reach
  # on the box, so let the hotspot interface through.
  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    ufw allow in on mn-gw comment "meternet sim phone" >/dev/null
  fi
  # Safety net: tear everything down in 60 minutes unless renewed.
  arm_teardown || true
  for i in $(seq 1 "$n"); do
    ip netns exec "$(ns "$i")" dhclient -4 -nw -pf "$(pidf "$i")" -lf "$(leasef "$i")" mn-phone
  done
  echo "$n phone(s) up behind $GW (uplink $UPLINK), asking the box for addresses; auto-teardown in 60 min"
  echo "an address: sudo ip netns exec phone ip -4 -o addr show dev mn-phone"
}

down() {
  systemctl stop 'meternet-sim-teardown*.timer' 2>/dev/null || true
  for p in $(ip netns list | awk '{print $1}' | grep -E '^phone[0-9]*$' || true); do
    local i=${p#phone}; i=${i:-1}
    if [ -f "$(pidf "$i")" ]; then
      ip netns exec "$p" dhclient -4 -r -pf "$(pidf "$i")" -lf "$(leasef "$i")" mn-phone 2>/dev/null \
        || kill "$(cat "$(pidf "$i")")" 2>/dev/null || true
      rm -f "$(pidf "$i")" "$(leasef "$i")"
    fi
    ip netns del "$p" 2>/dev/null || true
    ip link del "mn-pb$i" 2>/dev/null || true
    rm -rf "/etc/netns/$p"
  done
  iptables -D DOCKER-USER -i mn-gw -j ACCEPT 2>/dev/null || true
  iptables -D DOCKER-USER -o mn-gw -j ACCEPT 2>/dev/null || true
  nft delete table ip meternet_sim 2>/dev/null || true
  command -v ufw >/dev/null && ufw delete allow in on mn-gw >/dev/null 2>&1 || true
  ip link del mn-gw 2>/dev/null || true
  echo "phones removed"
}

# The uplink failing, as the phones see it: nothing they send gets out and
# nothing comes back, open connections included (dropping the NAT rule alone
# would leave them running). Hooked in before openNDS's forward chain.
uplink() {
  case "${1:-}" in
    down)
      nft add chain ip meternet_sim uplink '{ type filter hook forward priority -200; }'
      nft add rule ip meternet_sim uplink iifname mn-gw oifname "$UPLINK" drop
      nft add rule ip meternet_sim uplink iifname "$UPLINK" oifname mn-gw drop
      echo "uplink down" ;;
    up)
      nft delete chain ip meternet_sim uplink 2>/dev/null || true
      echo "uplink up" ;;
    *) echo "usage: $0 uplink down|up" >&2; exit 1 ;;
  esac
}

# A fresh unit name each time: a stopped transient timer can leave its
# service loaded, and systemd-run refuses to reuse the name.
arm_teardown() {
  systemctl stop 'meternet-sim-teardown*.timer' 2>/dev/null || true
  systemd-run --quiet --unit "meternet-sim-teardown-$(date +%s)" --on-active=60min "$(readlink -f "$0")" down
}

renew() {
  arm_teardown
  echo "auto-teardown in 60 min"
}

case "${1:-}" in
  up) up "${2:-1}" ;;
  down) down ;;
  uplink) uplink "${2:-}" ;;
  renew) renew ;;
  *) sed -n '2,18p' "$0"; exit 1 ;;
esac
