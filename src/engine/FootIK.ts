import * as THREE from "three";
import type { ParsedChibiInstance } from "../types/sdp";
import { canonicalBoneKey } from "./canonicalBones";

const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _pC = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _bendAxis = new THREE.Vector3();
const _bendNormal = new THREE.Vector3();
const _newB = new THREE.Vector3();
const _oldUpper = new THREE.Vector3();
const _newUpper = new THREE.Vector3();
const _oldLower = new THREE.Vector3();
const _newLower = new THREE.Vector3();
const _qWorld = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qLocal = new THREE.Quaternion();
const _qUpperDelta = new THREE.Quaternion();
const _qLowerDelta = new THREE.Quaternion();
const _qIdentity = new THREE.Quaternion();

/**
 * Analytical 2-bone limb IK solver with soft-stretch asymptotic clamp (prevents
 * knee/elbow hyperextension popping) and consistent hinge plane preservation.
 */
export function solveTwoBoneIK(
	upperNode: THREE.Object3D,
	midNode: THREE.Object3D,
	endNode: THREE.Object3D,
	targetWorld: THREE.Vector3,
	poleWorldHint: THREE.Vector3,
	weight = 1,
): boolean {
	if (weight <= 1e-4 || !upperNode.parent || !midNode.parent) return false;

	upperNode.updateWorldMatrix(true, false);
	midNode.updateWorldMatrix(true, false);
	endNode.updateWorldMatrix(true, false);

	_pA.setFromMatrixPosition(upperNode.matrixWorld);
	_pB.setFromMatrixPosition(midNode.matrixWorld);
	_pC.setFromMatrixPosition(endNode.matrixWorld);

	const len1 = _pA.distanceTo(_pB);
	const len2 = _pB.distanceTo(_pC);
	if (len1 < 1e-5 || len2 < 1e-5) return false;

	_toTarget.subVectors(targetWorld, _pA);
	const rawDist = _toTarget.length();
	if (rawDist < 1e-6) return false;

	// Soft-stretch asymptotic clamp between 98.5% and 99.9% of total limb length
	const totalLen = len1 + len2;
	const softStart = totalLen * 0.985;
	const hardMax = totalLen * 0.999;
	let dist = rawDist;
	if (dist > softStart) {
		const excess = dist - softStart;
		const span = hardMax - softStart;
		dist = softStart + span * (1 - Math.exp(-excess / Math.max(1e-5, span)));
	}
	dist = Math.max(Math.abs(len1 - len2) + 0.005, Math.min(hardMax, dist));

	_dir.copy(_toTarget).divideScalar(rawDist);

	// Derive knee/elbow bend plane from current pose blended with pole hint
	_oldUpper.subVectors(_pB, _pA).normalize();
	_bendNormal.copy(_oldUpper).addScaledVector(_dir, -_oldUpper.dot(_dir));
	if (_bendNormal.lengthSq() < 1e-5) {
		_bendNormal.copy(poleWorldHint).addScaledVector(_dir, -poleWorldHint.dot(_dir));
	}
	if (_bendNormal.lengthSq() < 1e-6) {
		_bendAxis.set(1, 0, 0);
		_bendNormal.crossVectors(_dir, _bendAxis);
	}
	if (_bendNormal.lengthSq() < 1e-6) return false;
	_bendNormal.normalize();

	// Ensure pole direction stays consistent with the anatomical bend hint (prevents knee flip)
	if (_bendNormal.dot(poleWorldHint) < -0.1) {
		_bendNormal.copy(poleWorldHint).addScaledVector(_dir, -poleWorldHint.dot(_dir));
		if (_bendNormal.lengthSq() > 1e-6) _bendNormal.normalize();
	}

	const cosA = Math.max(-1, Math.min(1, (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist)));
	const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
	_newB
		.copy(_pA)
		.addScaledVector(_dir, len1 * cosA)
		.addScaledVector(_bendNormal, len1 * sinA);

	// Rotate upper limb in world space
	_newUpper.subVectors(_newB, _pA).normalize();
	_qUpperDelta.setFromUnitVectors(_oldUpper, _newUpper);
	if (weight < 0.999) {
		_qUpperDelta.slerp(_qIdentity, 1 - weight);
	}

	upperNode.parent.getWorldQuaternion(_qParent);
	_qParentInv.copy(_qParent).invert();
	_qLocal.copy(_qParentInv).multiply(_qUpperDelta).multiply(_qParent).normalize();
	upperNode.quaternion.premultiply(_qLocal).normalize();
	upperNode.updateWorldMatrix(true, true);

	// Rotate lower limb in world space so end effector lands on target
	_pB.setFromMatrixPosition(midNode.matrixWorld);
	_pC.setFromMatrixPosition(endNode.matrixWorld);
	_oldLower.subVectors(_pC, _pB);
	_newLower.subVectors(targetWorld, _pB);
	if (_oldLower.lengthSq() < 1e-8 || _newLower.lengthSq() < 1e-8) return true;
	_oldLower.normalize();
	_newLower.normalize();

	_qLowerDelta.setFromUnitVectors(_oldLower, _newLower);
	if (weight < 0.999) {
		_qLowerDelta.slerp(_qIdentity, 1 - weight);
	}

	midNode.parent.getWorldQuaternion(_qParent);
	_qParentInv.copy(_qParent).invert();
	_qLocal.copy(_qParentInv).multiply(_qLowerDelta).multiply(_qParent).normalize();
	midNode.quaternion.premultiply(_qLocal).normalize();
	midNode.updateWorldMatrix(true, true);

	return true;
}

const _footPos = new THREE.Vector3();
const _targetFoot = new THREE.Vector3();
const _kneePole = new THREE.Vector3();

/**
 * Grounds left & right chibi feet onto arbitrary 3D stage floors/ramps/steps via 2-bone IK
 * whenever a foot dips below the stage surface at its `(x, z)` footprint.
 */
export function groundSlotFeet(
	instance: ParsedChibiInstance,
	groundAt: (x: number, z: number, maxY?: number) => number,
	weight = 0.85,
): void {
	if (weight <= 1e-4) return;
	instance.scene.updateWorldMatrix(true, true);

	// Character forward direction in world space (knee pole hint)
	instance.scene.getWorldQuaternion(_qWorld);
	_kneePole.set(0, 0, 1).applyQuaternion(_qWorld).normalize();

	const canonToNode = new Map<string, THREE.Object3D>();
	for (const p of instance.bonePaths) {
		const c = canonicalBoneKey(p);
		if (c && !canonToNode.has(c)) {
			const node = instance.boneMap[p];
			if (node) canonToNode.set(c, node);
		}
	}

	const footClearance = Math.max(0.04, (instance.hipsRestHeight || 0.76) * 0.085);

	for (const side of ["l", "r"] as const) {
		const thigh = canonToNode.get(`bip001 ${side} thigh`);
		const calf = canonToNode.get(`bip001 ${side} calf`);
		const foot = canonToNode.get(`bip001 ${side} foot`);
		if (!thigh || !calf || !foot) continue;

		_footPos.setFromMatrixPosition(foot.matrixWorld);
		const floorY = groundAt(_footPos.x, _footPos.z, _footPos.y + 1.2);
		const minFootY = floorY + footClearance;
		if (_footPos.y < minFootY - 0.005) {
			_targetFoot.set(_footPos.x, minFootY, _footPos.z);
			solveTwoBoneIK(thigh, calf, foot, _targetFoot, _kneePole, weight);
		}
	}
}
