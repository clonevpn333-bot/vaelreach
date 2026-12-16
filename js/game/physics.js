// Jolt Physics (github.com/jrouwe/JoltPhysics, MIT) via JoltPhysics.js WASM.
// Terrain is streamed as HeightField tiles around active bodies; trees/rocks/buildings become static
// bodies near the player; characters use CharacterVirtual; the buggy is a WheeledVehicle constraint.
import * as THREE from 'three';
import initJolt from '../../lib/jolt/jolt-physics.wasm-compat.js';
import { W } from '../world/heightmap.js';

export const L_STATIC = 0, L_MOVING = 1, L_DEBRIS = 2;
let J = null;

export class Physics {
  static async create(world, foliage) {
    if (!J) J = await initJolt();
    return new Physics(world, foliage);
  }
  constructor(world, foliage) {
    this.J = J; this.world = world; this.foliage = foliage;
    const s = new J.JoltSettings();
    const of = new J.ObjectLayerPairFilterTable(3);
    of.EnableCollision(L_STATIC, L_MOVING); of.EnableCollision(L_MOVING, L_MOVING);
    of.EnableCollision(L_DEBRIS, L_STATIC); of.EnableCollision(L_DEBRIS, L_MOVING);
    const bpi = new J.BroadPhaseLayerInterfaceTable(3, 2);
    bpi.MapObjectToBroadPhaseLayer(L_STATIC, new J.BroadPhaseLayer(0));
    bpi.MapObjectToBroadPhaseLayer(L_MOVING, new J.BroadPhaseLayer(1));
    bpi.MapObjectToBroadPhaseLayer(L_DEBRIS, new J.BroadPhaseLayer(1));
    s.mObjectLayerPairFilter = of; s.mBroadPhaseLayerInterface = bpi;
    s.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(bpi, 2, of, 3);
    s.mMaxBodies = 16384; s.mMaxBodyPairs = 32768; s.mMaxContactConstraints = 16384;
    this.jolt = new J.JoltInterface(s);
    J.destroy(s);
    this.system = this.jolt.GetPhysicsSystem();
    this.bi = this.system.GetBodyInterface();
    this.system.SetGravity(new J.Vec3(0, -9.81, 0));
    this.tiles = new Map();
    this.statics = new Map();   // foliage collider id -> BodyID
    this.bodies = new Map();    // BodyID index -> userData
    this._v = new J.Vec3(0, 0, 0); this._rv = new J.RVec3(0, 0, 0); this._q = new J.Quat(0, 0, 0, 1);
    this.filters = {
      bp: new J.DefaultBroadPhaseLayerFilter(this.jolt.GetObjectVsBroadPhaseLayerFilter(), L_MOVING),
      obj: new J.DefaultObjectLayerFilter(this.jolt.GetObjectLayerPairFilter(), L_MOVING),
      body: new J.BodyFilter(), shape: new J.ShapeFilter(),
    };
    this.TILE = 128; // samples per tile edge (stride TILE-1 cells)
  }
  v3(x, y, z) { return new J.Vec3(x, y, z); }
  rv3(x, y, z) { return new J.RVec3(x, y, z); }

  // ---------- terrain streaming ----------
  ensureAround(points, radius = 300) {
    const stride = (this.TILE - 1) * W.cell, need = new Set();
    for (const p of points) {
      const c0 = Math.floor((p.x - radius + W.half) / stride), c1 = Math.floor((p.x + radius + W.half) / stride);
      const r0 = Math.floor((p.z - radius + W.half) / stride), r1 = Math.floor((p.z + radius + W.half) / stride);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { if (c < 0 || r < 0 || c * (this.TILE - 1) >= W.res - 1 || r * (this.TILE - 1) >= W.res - 1) continue; need.add(r * 1000 + c); }
    }
    for (const k of need) if (!this.tiles.has(k)) this.tiles.set(k, this._tile(k % 1000, Math.floor(k / 1000)));
    for (const [k, id] of this.tiles) if (!need.has(k)) { this.bi.RemoveBody(id); this.bi.DestroyBody(id); this.tiles.delete(k); }
    // static colliders for trees / boulders near the points
    if (this.foliage) {
      const keep = new Set();
      for (const p of points) this.foliage.forEachNear(p.x, p.z, 70, (k, x, y, z, s, r, id) => {
        keep.add(id);
        if (this.statics.has(id)) return;
        const rock = r > 0.9;
        const shape = rock ? new J.SphereShape(r * 1.4) : new J.CylinderShape(4, r, 0.05);
        const bcs = new J.BodyCreationSettings(shape, new J.RVec3(x, y + (rock ? r * 0.3 : 4), z), J.Quat.prototype.sIdentity(), J.EMotionType_Static, L_STATIC);
        const b = this.bi.CreateBody(bcs); J.destroy(bcs);
        this.bi.AddBody(b.GetID(), J.EActivation_DontActivate);
        this.statics.set(id, b.GetID());
      });
      for (const [id, bid] of this.statics) if (!keep.has(id)) { this.bi.RemoveBody(bid); this.bi.DestroyBody(bid); this.statics.delete(id); }
    }
  }
  _tile(c, r) {
    const n = this.TILE, g0x = c * (n - 1), g0z = r * (n - 1), R = W.res, h = this.world.h;
    const st = new J.HeightFieldShapeSettings();
    st.mOffset = new J.Vec3(g0x * W.cell - W.half, 0, g0z * W.cell - W.half);
    st.mScale = new J.Vec3(W.cell, 1, W.cell);
    st.mSampleCount = n; st.mBlockSize = 4; st.mBitsPerSample = 8;
    st.mHeightSamples.resize(n * n);
    const buf = new Float32Array(J.HEAPF32.buffer, J.getPointer(st.mHeightSamples.data()), n * n);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
      const gx = Math.min(R - 1, g0x + x), gz = Math.min(R - 1, g0z + z);
      buf[z * n + x] = h[gz * R + gx];
    }
    const shape = st.Create().Get(); J.destroy(st);
    const bcs = new J.BodyCreationSettings(shape, new J.RVec3(0, 0, 0), J.Quat.prototype.sIdentity(), J.EMotionType_Static, L_STATIC);
    bcs.mFriction = 0.9;
    const body = this.bi.CreateBody(bcs); J.destroy(bcs);
    this.bi.AddBody(body.GetID(), J.EActivation_DontActivate);
    return body.GetID();
  }

  // ---------- static and dynamic boxes ----------
  addBox(x, y, z, hx, hy, hz, yaw = 0, dynamic = false, mass = 30, user = null) {
    const shape = new J.BoxShape(new J.Vec3(hx, hy, hz), 0.05);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const bcs = new J.BodyCreationSettings(shape, new J.RVec3(x, y, z), new J.Quat(q.x, q.y, q.z, q.w), dynamic ? J.EMotionType_Dynamic : J.EMotionType_Static, dynamic ? L_DEBRIS : L_STATIC);
    if (dynamic) { bcs.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia; bcs.mMassPropertiesOverride.mMass = mass; bcs.mFriction = 0.7; bcs.mRestitution = 0.15; }
    const b = this.bi.CreateBody(bcs); J.destroy(bcs);
    this.bi.AddBody(b.GetID(), dynamic ? J.EActivation_Activate : J.EActivation_DontActivate);
    if (user) this.bodies.set(b.GetID().GetIndexAndSequenceNumber(), user);
    return b;
  }
  // static box with yaw and pitch (ramps)
  addBoxR(x, y, z, hx, hy, hz, yaw, pitch) {
    const shape = new J.BoxShape(new J.Vec3(hx, hy, hz), 0.05);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    const bcs = new J.BodyCreationSettings(shape, new J.RVec3(x, y, z), new J.Quat(q.x, q.y, q.z, q.w), J.EMotionType_Static, L_STATIC);
    const b = this.bi.CreateBody(bcs); J.destroy(bcs); this.bi.AddBody(b.GetID(), J.EActivation_DontActivate); return b;
  }
  // kinematic box (traffic): moved with moveKinematic, pushes dynamic bodies and characters, ignores forces
  addKinematicBox(x, y, z, hx, hy, hz, yaw = 0) {
    const shape = new J.BoxShape(new J.Vec3(hx, hy, hz), 0.05);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const bcs = new J.BodyCreationSettings(shape, new J.RVec3(x, y, z), new J.Quat(q.x, q.y, q.z, q.w), J.EMotionType_Kinematic, L_MOVING);
    const b = this.bi.CreateBody(bcs); J.destroy(bcs);
    this.bi.AddBody(b.GetID(), J.EActivation_Activate); return b;
  }
  moveKinematic(body, x, y, z, q, dt) {
    const p = new J.RVec3(x, y, z), r = new J.Quat(q.x, q.y, q.z, q.w);
    this.bi.MoveKinematic(body.GetID(), p, r, Math.max(dt, 1e-3)); J.destroy(p); J.destroy(r);
  }
  removeBody(body) { const id = body.GetID(); this.bi.RemoveBody(id); this.bi.DestroyBody(id); }
  bodyTransform(body, obj) {
    const p = body.GetPosition(), r = body.GetRotation();
    obj.position.set(p.GetX(), p.GetY(), p.GetZ()); obj.quaternion.set(r.GetX(), r.GetY(), r.GetZ(), r.GetW());
  }
  impulse(body, x, y, z) { this.bi.AddImpulse(body.GetID(), new J.Vec3(x, y, z)); this.bi.ActivateBody(body.GetID()); }

  // ---------- queries ----------
  raycast(o, d, len) {
    const ray = new J.RRayCast(new J.RVec3(o.x, o.y, o.z), new J.Vec3(d.x * len, d.y * len, d.z * len));
    const col = new J.CastRayClosestHitCollisionCollector();
    const rs = new J.RayCastSettings();
    this.system.GetNarrowPhaseQuery().CastRay(ray, rs, col, this.filters.bp, this.filters.obj, this.filters.body, this.filters.shape);
    let res = null;
    if (col.HadHit()) {
      const f = col.mHit.mFraction;
      res = { t: f * len, x: o.x + d.x * f * len, y: o.y + d.y * f * len, z: o.z + d.z * f * len, body: col.mHit.mBodyID.GetIndexAndSequenceNumber() };
    }
    J.destroy(ray); J.destroy(col); J.destroy(rs);
    return res;
  }

  // ---------- characters ----------
  createCharacter(pos, { radius = 0.35, height = 1.1 } = {}) {
    const shape = new J.RotatedTranslatedShapeSettings(new J.Vec3(0, 0.5 * height + radius, 0), J.Quat.prototype.sIdentity(),
      new J.CapsuleShapeSettings(0.5 * height, radius)).Create().Get();
    const st = new J.CharacterVirtualSettings();
    st.mMass = 80; st.mMaxSlopeAngle = 50 * Math.PI / 180; st.mMaxStrength = 300; st.mShape = shape;
    st.mBackFaceMode = J.EBackFaceMode_CollideWithBackFaces; st.mCharacterPadding = 0.02; st.mPenetrationRecoverySpeed = 1;
    st.mPredictiveContactDistance = 0.1; st.mSupportingVolume = new J.Plane(J.Vec3.prototype.sAxisY(), -radius);
    const ch = new J.CharacterVirtual(st, new J.RVec3(pos.x, pos.y, pos.z), J.Quat.prototype.sIdentity(), this.system);
    J.destroy(st);
    const us = new J.ExtendedUpdateSettings();
    us.mStickToFloorStepDown = new J.Vec3(0, -0.6, 0); us.mWalkStairsStepUp = new J.Vec3(0, 0.45, 0);
    const self = this, tv = new J.Vec3(0, 0, 0), trv = new J.RVec3(0, 0, 0), g = new J.Vec3(0, -9.81, 0);
    return {
      ch, us,
      get onGround() { return ch.GetGroundState() === J.EGroundState_OnGround; },
      get groundState() { return ch.GetGroundState(); },
      velocity(out) { const v = ch.GetLinearVelocity(); return out.set(v.GetX(), v.GetY(), v.GetZ()); },
      setVelocity(v) { tv.Set(v.x, v.y, v.z); ch.SetLinearVelocity(tv); },
      position(out) { const p = ch.GetPosition(); return out.set(p.GetX(), p.GetY(), p.GetZ()); },
      setPosition(p) { trv.Set(p.x, p.y, p.z); ch.SetPosition(trv); },
      groundVelocity(out) { const v = ch.GetGroundVelocity(); return out.set(v.GetX(), v.GetY(), v.GetZ()); },
      update(dt, gravityScale = 1) {
        ch.UpdateGroundVelocity();
        g.Set(0, -9.81 * gravityScale, 0);
        ch.ExtendedUpdate(dt, g, us, self.filters.bp, self.filters.obj, self.filters.body, self.filters.shape, self.jolt.GetTempAllocator());
      },
      destroy() { J.destroy(ch); },
    };
  }

  // ---------- buggy ----------
  createBuggy(pos, yaw = 0) { return this.createCar(pos, yaw); }
  // generic 4-wheel car: o = { hw, hl, hh, mass, wheelR, wheelY, torque, maxRPM, steer, grip }
  createCar(pos, yaw = 0, o = {}) {
    const hw = o.hw ?? 0.95, hh = o.hh ?? 0.35, hl = o.hl ?? 1.9;
    const shape = new J.OffsetCenterOfMassShapeSettings(new J.Vec3(0, -hh - 0.25, 0), new J.BoxShapeSettings(new J.Vec3(hw, hh, hl), 0.05)).Create().Get();
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const bcs = new J.BodyCreationSettings(shape, new J.RVec3(pos.x, pos.y, pos.z), new J.Quat(q.x, q.y, q.z, q.w), J.EMotionType_Dynamic, L_MOVING);
    bcs.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia; bcs.mMassPropertiesOverride.mMass = o.mass ?? 900; bcs.mFriction = 0.3; bcs.mLinearDamping = 0.05; bcs.mAngularDamping = 0.4;
    const body = this.bi.CreateBody(bcs); J.destroy(bcs);
    this.bi.AddBody(body.GetID(), J.EActivation_Activate);
    const vs = new J.VehicleConstraintSettings();
    vs.mMaxPitchRollAngle = 70 * Math.PI / 180;
    vs.mWheels.clear();
    const wy = o.wheelY ?? -0.05, wx = o.wheelX ?? hw + 0.05, wf = o.wheelF ?? hl - 0.45, wr = o.wheelR2 ?? -hl + 0.5;
    const wheels = [[wx, wy, wf], [-wx, wy, wf], [wx, wy, wr], [-wx, wy, wr]];
    const ws = [];
    wheels.forEach((p, i) => {
      const w = new J.WheelSettingsWV();
      w.mPosition = new J.Vec3(p[0], p[1], p[2]);
      w.mMaxSteerAngle = i < 2 ? (o.steer ?? 0.55) : 0;
      w.mMaxHandBrakeTorque = i < 2 ? 0 : 4000;
      w.mRadius = o.wheelR ?? 0.48; w.mWidth = o.wheelW ?? 0.38;
      w.mSuspensionMinLength = o.suspMin ?? 0.25; w.mSuspensionMaxLength = o.suspMax ?? 0.65;
      w.mSuspensionSpring.mFrequency = o.spring ?? 1.6; w.mSuspensionSpring.mDamping = 0.55;
      vs.mWheels.push_back(w); ws.push(w);
    });
    const cs = new J.WheeledVehicleControllerSettings();
    cs.mEngine.mMaxTorque = o.torque ?? 650; cs.mEngine.mMaxRPM = o.maxRPM ?? 7000;
    cs.mTransmission.mClutchStrength = 10;
    cs.mDifferentials.clear();
    const fd = new J.VehicleDifferentialSettings(); fd.mLeftWheel = 0; fd.mRightWheel = 1; fd.mEngineTorqueRatio = 0.4;
    const rd = new J.VehicleDifferentialSettings(); rd.mLeftWheel = 2; rd.mRightWheel = 3; rd.mEngineTorqueRatio = 0.6;
    cs.mDifferentials.push_back(fd); cs.mDifferentials.push_back(rd);
    vs.mController = cs;
    vs.mAntiRollBars.clear();
    const ar1 = new J.VehicleAntiRollBar(); ar1.mLeftWheel = 0; ar1.mRightWheel = 1;
    const ar2 = new J.VehicleAntiRollBar(); ar2.mLeftWheel = 2; ar2.mRightWheel = 3;
    vs.mAntiRollBars.push_back(ar1); vs.mAntiRollBars.push_back(ar2);
    const con = new J.VehicleConstraint(body, vs);
    con.SetVehicleCollisionTester(new J.VehicleCollisionTesterCastCylinder(L_MOVING, 0.05));
    this.system.AddConstraint(con);
    const listener = new J.VehicleConstraintStepListener(con);
    this.system.AddStepListener(listener);
    const ctrl = J.castObject(con.GetController(), J.WheeledVehicleController);
    const self = this, right = new J.Vec3(1, 0, 0), up = new J.Vec3(0, 1, 0);
    return {
      body, con, ctrl,
      drive(fwd, steer, brake, hand) {
        ctrl.SetDriverInput(fwd, steer, brake, hand);
        if (fwd || steer || brake) self.bi.ActivateBody(body.GetID());
      },
      wheelLocal(i, obj) {
        const m = con.GetWheelLocalTransform(i, right, up);
        const t = m.GetTranslation(), r = m.GetRotation().GetQuaternion();
        obj.position.set(t.GetX(), t.GetY(), t.GetZ()); obj.quaternion.set(r.GetX(), r.GetY(), r.GetZ(), r.GetW());
      },
      wheelContact(i) { return con.GetWheel(i).HasContact(); },
      speed() { const v = body.GetLinearVelocity(); return Math.hypot(v.GetX(), v.GetY(), v.GetZ()); },
      velocity(out) { const v = body.GetLinearVelocity(); return out.set(v.GetX(), v.GetY(), v.GetZ()); },
      rpm() { return ctrl.GetEngine().GetCurrentRPM(); },
      transform(obj) { self.bodyTransform(body, obj); },
      angular(out) { const v = body.GetAngularVelocity(); return out.set(v.GetX(), v.GetY(), v.GetZ()); },
      setVelocity(v) { self.bi.SetLinearVelocity(body.GetID(), new J.Vec3(v.x, v.y, v.z)); },
      destroy() { self.system.RemoveStepListener(listener); self.system.RemoveConstraint(con); self.bi.RemoveBody(body.GetID()); self.bi.DestroyBody(body.GetID()); },
      reset(p, yaw2) {
        const q2 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw2);
        self.bi.SetPositionAndRotation(body.GetID(), new J.RVec3(p.x, p.y, p.z), new J.Quat(q2.x, q2.y, q2.z, q2.w), J.EActivation_Activate);
        self.bi.SetLinearAndAngularVelocity(body.GetID(), new J.Vec3(0, 0, 0), new J.Vec3(0, 0, 0));
      },
    };
  }

  step(dt) {
    const sub = dt > 1 / 45 ? 2 : 1;
    this.jolt.Step(Math.min(dt, 1 / 20), sub);
  }
}
