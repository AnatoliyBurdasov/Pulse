"""Photo privacy, persistence and validation over real local/remote HTTP."""
import base64
import struct
import unittest
import zlib
from test_cabinet import CabinetHTTP as Fixture
import avatars
import server

def rgb(color):
    return base64.b64encode(bytes(color)*(avatars.SIZE**2)).decode("ascii")

def decode_png(image):
    assert image[:8]==b"\x89PNG\r\n\x1a\n"
    offset=8; compressed=b""; dims=None
    while offset<len(image):
        n=struct.unpack(">I",image[offset:offset+4])[0]
        kind=image[offset+4:offset+8]; payload=image[offset+8:offset+8+n]
        if kind==b"IHDR":dims=struct.unpack(">IIBBBBB",payload)
        if kind==b"IDAT":compressed+=payload
        offset+=12+n
    return dims,zlib.decompress(compressed)

class AvatarHTTP(unittest.TestCase):
    setUp=Fixture.setUp
    fixture_setup=Fixture.fixture_setup
    req=Fixture.req
    t=Fixture.t
    profile=Fixture.profile
    login=Fixture.login
    remote=Fixture.remote
    c=Fixture.c

    def test_add_replace_remove_and_private_cabinet(self):
        p,code=self.profile("Alex")
        other,other_code=self.profile("Other")
        path="knowledge/profiles/"+p["id"]
        self.assertIsNone(self.t(path)["profile"]["avatarVersion"])
        self.t(path+"/avatar",wanted=404)
        _,a,_=self.login(code,True)
        _,b,_=self.login(other_code,True)
        self.assertIsNone(self.c("cabinet/session",cookie=a,remote=True)[0]["profile"]["avatar"])
        version=self.t(path+"/avatar","PATCH",{"rgb":rgb((200,10,45))})["avatarVersion"]
        self.assertEqual(self.t(path)["profile"]["avatarVersion"],version)
        d=self.t("knowledge")
        self.assertEqual(next(x for x in d["profiles"] if x["id"]==p["id"])["avatarVersion"],version)
        self.assertIsNone(next(x for x in d["profiles"] if x["id"]==other["id"])["avatarVersion"])
        image,headers=self.req("/api/"+path+"/avatar?v="+version,headers=self.auth)
        self.assertEqual(headers["Content-Type"],"image/png")
        self.assertEqual(headers["Cache-Control"],"no-store")
        dims,raw=decode_png(image)
        self.assertEqual(dims,(192,192,8,2,0,0,0))
        self.assertEqual(raw,b"".join(b"\x00"+bytes((200,10,45))*192 for _ in range(192)))
        own=self.c("cabinet/session",cookie=a,remote=True)[0]["profile"]["avatar"]
        self.assertEqual(base64.b64decode(own.split(",",1)[1]),image)
        self.assertIsNone(self.c("cabinet/session",cookie=b,remote=True)[0]["profile"]["avatar"])
        self.req("/api/"+path+"/avatar",wanted=401)
        self.req("/api/"+path+"/avatar","PATCH",{"rgb":rgb((2,3,4))},wanted=401)
        self.c(path+"/avatar",cookie=b,wanted=404,remote=True)
        self.c(path+"/avatar","PATCH",{"rgb":rgb((2,3,4))},b,404,True)
        self.c("cabinet/session",cookie="",wanted=401,remote=True)
        # Original profile identity/access remains intact when replacing.
        updated=self.t(path+"/avatar","PATCH",{"rgb":rgb((50,80,90))})["avatarVersion"]
        self.assertNotEqual(version,updated)
        server.initialize()
        self.assertEqual(self.t(path)["profile"]["avatarVersion"],updated)
        img2=self.t(path+"/avatar")
        self.assertNotEqual(img2,image)
        self.assertEqual(self.c("cabinet/session",cookie=a,remote=True)[0]["profile"]["avatar"],"data:image/png;base64,"+base64.b64encode(img2).decode())
        self.t(path+"/avatar","DELETE")
        self.t(path+"/avatar",wanted=404)
        self.assertIsNone(self.c("cabinet/session",cookie=a,remote=True)[0]["profile"]["avatar"])
        self.assertEqual(self.t(path)["profile"]["name"],"Alex")

    def test_reject_non_pixel_data_and_oversize(self):
        p,_=self.profile()
        path="knowledge/profiles/"+p["id"]+"/avatar"
        valid=rgb((10,20,30))
        saved=self.t(path,"PATCH",{"rgb":valid})["avatarVersion"]
        for v in (None,{},[], "<svg>alert(1)</svg>", "!"*len(valid), valid[:-4]):
            self.t(path,"PATCH",{"rgb":v},400)
        self.t(path,"PATCH",{"rgb":valid,"filename":"private.jpg"},400)
        self.t(path,"PATCH",{"rgb":"A"*(len(valid)+4096)},413)
        self.assertEqual(self.t(path.rsplit("/",1)[0])["profile"]["avatarVersion"],saved)
        self.assertEqual(decode_png(self.t(path))[1][:4],bytes((0,10,20,30)))

    def test_migrate_profile_and_delete_cascade(self):
        p,_=self.profile()
        pid=p["id"]
        with server.database(True) as db:
            db.execute("DROP TABLE profile_avatars")
        server.initialize()
        path="knowledge/profiles/"+pid
        self.assertIsNone(self.t(path)["profile"]["avatarVersion"])
        self.t(path+"/avatar","PATCH",{"rgb":rgb((1,2,3))})
        self.t(path,"DELETE")
        with server.database() as db:
            self.assertIsNone(db.execute("SELECT 1 FROM profile_avatars WHERE profile_id=?",(pid,)).fetchone())
        self.t(path+"/avatar",wanted=404)

del Fixture
