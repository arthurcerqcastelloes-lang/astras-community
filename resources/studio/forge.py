"""Create a jointed fantasy character. Only the JSON data file is user-controlled."""
import bpy
import bmesh
import json
import math
import os
import sys
from mathutils import Vector, Matrix
from math import sin, pi

config = json.load(open(sys.argv[-1], encoding='utf8'))
os.chdir(os.path.dirname(os.path.abspath(sys.argv[-1])))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.frame_end = 96
scene.render.fps = 24
scene.render.engine = 'CYCLES'
scene.cycles.samples = 30
scene.cycles.use_denoising = False
scene.render.resolution_x = scene.render.resolution_y = 640
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new('Midnight')
scene.world.color = (.018,.026,.06)
reference = config.get('reference')
base = (.18,.076,.048)
breadth = 1
height = 1
if reference:
    image = bpy.data.images.load(reference)
    image.scale(96,96)
    pixels = list(image.pixels)
    bg = pixels[:3]
    rows = []
    colors = []
    for y in range(96):
        row = []
        for x in range(96):
            i = 4*(96*y+x)
            rgb = pixels[i:i+3]
            if pixels[i+3] > .45 and (pixels[3]<.4 or sum(abs(a-b) for a,b in zip(rgb,bg))>.13):
                row.append(x)
                colors.append(rgb)
        if row:
            rows.append(max(row)-min(row)+1)
    if len(rows)>12:
        breadth = min(1.35,max(.75,sum(rows)//len(rows)/len(rows)*2.4))
        height = min(1.2,max(.82,len(rows)/max(rows)*.7))
        base = tuple(max(.04,min(.7,sum(channel)/len(colors))) for channel in zip(*colors))
    image.pack()

def material(name,color,metal=0,glow=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color,1)
    m.use_nodes = True
    shader = m.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color,1)
    shader.inputs['Metallic'].default_value = metal
    shader.inputs['Roughness'].default_value = .34
    if glow:
        shader.inputs['Emission Color'].default_value = (*color,1)
        shader.inputs['Emission Strength'].default_value = glow
    return m

skin = material('Obsidian hide',base)
gold = material('Engraved brass',(.83,.41,.09),.78)
dark = material('Basalt',(.022,.035,.063),.36)
bone = material('Ivory',(.83,.65,.42))
magic = material('Arcane turquoise',(.035,.89,.76),0,3)
wing = material('Wing membrane',(.025,.24,.22),.27)
texture = bpy.data.images.new('Scales',width=128,height=128)
texels = []
for y in range(128):
    for x in range(128):
        u = (x+8*((y//16)%2))%16-8
        value = .48+.52*((y+u*u/12)%16)/16
        texels.extend([v*value for v in base]+[1])
texture.pixels[:] = texels
texture.pack()
node = skin.node_tree.nodes.new('ShaderNodeTexImage')
node.image = texture
skin.node_tree.links.new(node.outputs['Color'],skin.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
arm = bpy.data.armatures.new('Guardian')
rig = bpy.data.objects.new('Guardian',arm)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
def joint(name,a,b,parent=None):
    j = arm.edit_bones.new(name)
    j.head,j.tail = a,b
    if parent:
        j.parent = arm.edit_bones[parent]
joint('Root',(0,0,0),(0,0,1.3))
joint('Chest',(0,0,1.3),(0,0,2.54),'Root')
joint('Skull',(0,0,2.54),(0,0,3.24),'Chest')
for s in [-1,1]:
    k = str(s)
    joint('Arm'+k,(s*.65,0,2.4),(s*.99,-.04,1.85),'Chest')
    joint('Fist'+k,(s*.99,-.04,1.85),(s*.95,-.35,1.35),'Arm'+k)
    joint('Leg'+k,(s*.27,0,1.37),(s*.46,-.12,.72),'Root')
    joint('Shin'+k,(s*.46,-.12,.72),(s*.5,.05,.16),'Leg'+k)
    joint('Wing'+k,(s*.4,.27,2.3),(s*1.7,.5,3.4),'Chest')
bpy.ops.object.mode_set(mode='OBJECT')
parts = []
def attach(name,mat,parent):
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(mat)
    obj.parent = rig
    obj.parent_type = 'BONE'
    obj.parent_bone = parent
    obj.matrix_parent_inverse = (rig.matrix_world @ rig.pose.bones[parent].matrix @
        Matrix.Translation((0,arm.bones[parent].length,0))).inverted()
    parts.append(obj)
    return obj

def oval(name,pos,size,mat,parent='Chest'):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16,ring_count=10,location=pos)
    obj = attach(name,mat,parent)
    obj.scale = size
    for face in obj.data.polygons:
        face.use_smooth = True
    return obj

def taper(a,b,r,t,mat,parent):
    delta = Vector(b)-Vector(a)
    bpy.ops.mesh.primitive_cone_add(vertices=12,radius1=r,radius2=t,depth=delta.length,location=(Vector(a)+Vector(b))/2)
    obj = attach('Spire',mat,parent)
    obj.rotation_euler = delta.to_track_quat('Z','Y').to_euler()
    return obj

oval('Core',(0,0,1.78),(.46,.36,.66),skin)
oval('Chest',(0,0,2.28),(.79,.44,.51),skin)
oval('Girdle',(0,0,1.43),(.53,.42,.16),gold,'Root')
oval('Gem',(0,-.45,2.34),(.135,.08,.18),magic)
oval('Skull',(0,-.13,2.98),(.44,.43,.51),skin,'Skull')
muzzle = oval('Muzzle',(0,-.52,2.85),(.34,.29,.24),dark,'Skull')
bpy.ops.mesh.primitive_torus_add(major_radius=.114,minor_radius=.021,location=(0,-.81,2.72),rotation=(pi/2,0,0))
attach('Nose ring',gold,'Skull')
for s in [-1,1]:
    k = str(s)
    oval('Eye',(s*.197,-.528,3.09),(.091,.05,.042),magic,'Skull').rotation_euler.y = -.32*s
    taper((s*.31,-.08,3.22),(s*.77,.02,3.36),.153,.089,bone,'Skull')
    taper((s*.77,.02,3.36),(s*.91,.19,3.76),.093,0,bone,'Skull')
    oval('Pauldron',(s*.69,0,2.43),(.385,.4,.32),gold,'Arm'+k)
    for i in range(3):
        taper((s*(.5+i*.175),0,2.58),(s*(.61+i*.22),.03,2.94-i*.06),.088,0,dark,'Arm'+k)
    for name,r,mat in [('Arm',.244,skin),('Fist',.21,dark),('Leg',.288,skin),('Shin',.21,dark)]:
        j = arm.bones[name+k]
        taper(j.head_local,j.tail_local,r,r*.75,mat,name+k)
        oval('Joint',j.tail_local,(r*.83,)*3,mat,name+k)
    oval('Hoof',(s*.5,-.09,.145),(.25,.34,.15),dark,'Shin'+k)
    oval('Gauntlet',(s*.95,-.35,1.33),(.214,.236,.24),gold,'Fist'+k)
    anchor=(s*.4,.27,2.3)
    tips=[(s*x,y,z) for x,y,z in [(1.65,.62,3.86),(2.87,.69,3.41),(2.39,.65,2.72),(2.14,.66,2.02),(1.31,.62,1.56)]]
    mesh=bpy.data.meshes.new('Membrane')
    mesh.from_pydata([anchor]+tips,[],[(0,i,i+1) for i in range(1,5)])
    obj=bpy.data.objects.new('Membrane',mesh)
    scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    attach('Membrane',wing,'Wing'+k)
    for tip in tips:
        taper(anchor,tip,.081,.014,gold,'Wing'+k)
joint_parts=[]
for i in range(9):
    a=(.85*sin(i*.32),.23+i*.23,1.36-.72*sin(i*.38))
    b=(.85*sin((i+1)*.32),.46+i*.23,1.36-.72*sin((i+1)*.38))
    joint_parts.append(taper(a,b,.18-i*.017,.163-i*.017,wing,'Root'))
    joint_parts.append(taper(a,(a[0],a[1]+.09,a[2]+.22),.08,0,gold,'Root'))
for i in range(3):
    bpy.ops.mesh.primitive_torus_add(major_radius=1.5+i*.12,minor_radius=.014,location=(0,0,1.8))
    halo=attach('Rune',magic,'Root')
    for frame,scale in [(1,.001),(38,.001),(49,1),(68,.001),(96,.001)]:
        halo.scale=(scale,)*3
        halo.rotation_euler=(i*.7,frame*.042,i)
        for key in ('rotation_euler','scale'):
            halo.keyframe_insert(key,frame=frame)
mode=config.get('motion','transform')
rig.scale=(breadth,1,height)
for frame in (1,15,26,34,43,54,66,78,86,96):
    power={15:-.42,26:1,34:.3,66:-.48,78:1,86:.3}.get(frame,0)
    dragon = 1 if mode=='dragon' else 0 if mode=='combat' else max(0,min(1,(frame-40)/16))
    for i,part in enumerate(joint_parts):
        part.scale=(max(.001,min(1,dragon*2-i/18)),)*3
        part.keyframe_insert('scale',frame=frame)
    for j in rig.pose.bones:
        j.rotation_mode='XYZ'
        side=-1 if j.name.endswith('-1') else 1
        if j.name.startswith('Wing'):
            j.scale=(max(.001,dragon),)*3
            j.rotation_euler.y=.26*sin(frame*.26)
            j.keyframe_insert('scale',frame=frame)
        elif j.name=='Chest':
            j.rotation_euler.y=power*.56
            j.rotation_euler.x=.12*power
        elif j.name.startswith('Arm'):
            j.rotation_euler.x=-power*(1.47 if side==1 else -.52)
        elif j.name.startswith('Fist'):
            j.rotation_euler.x=-.33+.36*power
        elif j.name=='Skull':
            j.rotation_euler.y=-power*.34
        elif j.name.startswith('Leg'):
            j.rotation_euler.x=side*.17*power
        j.keyframe_insert('rotation_euler',frame=frame)
    muzzle.scale.y=.29+.38*dragon
    muzzle.location.y=-.52-.22*dragon
    muzzle.keyframe_insert('scale',frame=frame)
    muzzle.keyframe_insert('location',frame=frame)
for obj in parts:
    obj.data.validate(clean_customdata=False)
    bm=bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(obj.data)
    bm.free()
    if not obj.data.polygons:
        raise ValueError('Empty mesh')
for pos,energy,color in [((4,-5,7),850,(1,.76,.49)),((-3,-3,5),550,(.43,.68,1)),((0,4,6),1100,(.24,.88,1))]:
    bpy.ops.object.light_add(type='AREA',location=pos)
    light=bpy.context.object
    light.data.energy=energy
    light.data.color=color
    light.data.size=4
    light.rotation_euler=(Vector((0,0,2))-light.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.camera_add(location=(3.8,-11,4.8))
scene.camera=bpy.context.object
scene.camera.rotation_euler=(Vector((0,0,2))-scene.camera.location).to_track_quat('-Z','Y').to_euler()
scene.camera.data.type='ORTHO'
scene.camera.data.ortho_scale=6.4*max(1,breadth)
scene.frame_set(60)
scene.render.filepath=os.path.abspath('preview.png')
bpy.ops.render.render(write_still=True)
if config.get('movie'):
    scene.render.resolution_percentage = 75
    scene.cycles.samples = 4
    scene.render.filepath = os.path.abspath('frame-')
    scene.render.use_persistent_data = True
    bpy.ops.render.render(animation=True)
    scene.render.resolution_percentage = 100
    scene.cycles.samples = 30
scene.render.filepath = '//render-'
scene.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('guardian.blend'))
bpy.ops.export_scene.gltf(filepath=os.path.abspath('guardian.glb'),export_format='GLB',export_animations=True,export_animation_mode='SCENE')
bpy.ops.export_scene.fbx(filepath=os.path.abspath('guardian.fbx'),add_leaf_bones=False,bake_anim_use_nla_strips=False,bake_anim_use_all_actions=False,bake_anim_simplify_factor=0,path_mode='COPY',embed_textures=True)
# Validate the serialized files independently of the source scene.
for ext in ('glb','fbx','blend'):
    filename=os.path.abspath('guardian.'+ext)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext=='glb':
        bpy.ops.import_scene.gltf(filepath=filename)
    elif ext=='fbx':
        bpy.ops.import_scene.fbx(filepath=filename)
    else:
        bpy.ops.wm.open_mainfile(filepath=filename,load_ui=False)
    model=next(o for o in bpy.data.objects if o.type=='ARMATURE')
    if len(model.data.bones)<13 or len(bpy.data.meshes)<30:
        raise ValueError('Incomplete export '+ext)
    def pose(frame):
        bpy.context.scene.frame_set(frame)
        return model.pose.bones['Arm1'].matrix.copy()
    if pose(1)==pose(26):
        raise ValueError('Static export '+ext)
    print('Verified',ext,flush=True)
