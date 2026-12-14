# Records docs/terminal.mp4 from live 1Claw calls: vhs docs/demo.tape
Output docs/terminal.mp4
Set Shell bash
Set FontSize 18
Set Width 1280
Set Height 720
Set Padding 20
Set TypingSpeed 25ms
Set Theme "Catppuccin Mocha"

Hide
Type `export PS1='> ' && alias policy-pager="node $PWD/src/policy-pager.ts" && sed -i '/^PAGER_NTFY_TOPIC=/d' .env && clear` Enter
Show

Type "# policy-pager: a phone push whenever 1Claw access changes" Enter
Type "policy-pager subscribe" Enter
Wait@20s
Sleep 2s
Type "# org webhooks for policy.created, policy.deleted, approval.created" Enter
Type "policy-pager list" Enter
Wait@20s
Sleep 2s
Type "# grant an agent read access to a path, then take it away" Enter
Type "policy-pager test" Enter
Wait@90s
Sleep 3s
Type "# both changes reached the ntfy topic. clean up:" Enter
Type "policy-pager remove all && policy-pager list" Enter
Wait@20s
Sleep 4s

Hide
Type `sed -i '/^PAGER_NTFY_TOPIC=/d' .env` Enter
Sleep 1s
