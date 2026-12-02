// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Keyturn} from "../src/Keyturn.sol";
import {KeyturnReceipt} from "../src/KeyturnReceipt.sol";

/// @notice Deploys KeyturnReceipt + Keyturn and binds them.
/// Usage (encrypted keystore, legacy tx as Aevum prefers):
///   forge script script/Deploy.s.sol --rpc-url aevum --account aevum-deployer --broadcast --legacy
/// Optional env: TOKEN, REVEAL_WINDOW, DISPUTE_WINDOW, BOND_COOLDOWN, FEE_BPS, FEE_RECIPIENT
contract Deploy is Script {
    function run() external returns (Keyturn kt, KeyturnReceipt receipt) {
        address token = vm.envOr("TOKEN", address(0x456569838f1d43009A91ebA4263147Afd7233483)); // tUSD8
        uint64 revealWindow = uint64(vm.envOr("REVEAL_WINDOW", uint256(10 minutes)));
        uint64 disputeWindow = uint64(vm.envOr("DISPUTE_WINDOW", uint256(10 minutes)));
        uint64 bondCooldown = uint64(vm.envOr("BOND_COOLDOWN", uint256(30 minutes)));
        uint16 feeBps = uint16(vm.envOr("FEE_BPS", uint256(100)));

        vm.startBroadcast();
        address feeRecipient = vm.envOr("FEE_RECIPIENT", msg.sender);
        receipt = new KeyturnReceipt();
        kt = new Keyturn(IERC20(token), receipt, revealWindow, disputeWindow, bondCooldown, feeBps, feeRecipient);
        receipt.bind(address(kt));
        vm.stopBroadcast();

        console.log("KeyturnReceipt:", address(receipt));
        console.log("Keyturn:       ", address(kt));
    }
}
