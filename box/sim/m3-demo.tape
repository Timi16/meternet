# The M3 demo video, recorded with VHS (https://github.com/charmbracelet/vhs):
#   vhs box/sim/m3-demo.tape
# Run from the repo root on a machine that can ssh to the test server, with
# the box, the simulated phone and its wallet up (box/README.md, "Test it
# without Wi-Fi hardware").

Output m3-demo.mp4

Set Shell "bash"
Set FontSize 15
Set Width 1500
Set Height 1060
Set Padding 24
Set Theme "Dracula"
Set TypingSpeed 35ms
Set WindowBar Colorful

Hide
Type "export PS1='$ ' && alias testbox='ssh -q -i ~/.ssh/meternet meternet@162.35.126.18'"
Enter
Type "testbox 'cd meternet/repo && sudo ip netns exec phone node box/sim/demo.mjs --reset' && clear"
Enter
Wait+Line@3m /^\$$/
Show

Type "# MeterNet M3: the hotspot box, on CKB testnet. Part 1 of 2: one live session."
Enter
Sleep 1s
Type "# Real openNDS + meterd + FNN v0.9.1. The phone is a Linux network namespace on the box's hotspot interface."
Enter
Sleep 2s
Type "testbox 'cd meternet/repo && sudo ip netns exec phone node box/sim/demo.mjs'"
Sleep 600ms
Enter
Wait+Screen@4m /Done: .* payments, cut in/
Sleep 6s

Type "clear"
Enter
Type "# Part 2 of 2: the failure lab, 6 scenarios x 3 runs. Anyone can re-check it from the published evidence:"
Enter
Sleep 1s
Type "# every preimage against its payment hash, both channel funding txs on-chain, every cut recomputed from the box's log."
Enter
Sleep 2s
Type "node evidence/week-3/verify.mjs | grep -v '^  ok   box-lab' | tail -32"
Sleep 600ms
Enter
Wait+Screen@2m /all checks passed|FAILED/
Sleep 10s
